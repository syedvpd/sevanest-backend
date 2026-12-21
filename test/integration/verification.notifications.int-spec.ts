import '../support/env-api-integration';
import { ApiApp, createApiApp, loginAdmin } from '../support/api-app';
import {
  approveCheck,
  as,
  checkIdOf,
  createArea,
  onboardWorker,
  setRequiredChecks,
  uploadDocument,
} from '../support/workforce';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VerificationService } from '../../src/modules/verification/verification.service';
import { OutboxService } from '../../src/common/outbox/outbox.service';
import { UsersRepository } from '../../src/modules/users/users.repository';
import { SAMPLE_PNG } from '../support/images';
import { PUSH_PROVIDER } from '../../src/integrations/notifications/notification-providers.interface';
import { InMemoryPushProvider } from '../../src/integrations/notifications/messaging-providers';
import {
  DEFAULT_IN_APP_TEMPLATES,
  RECHECK_REQUEST_TEMPLATE,
} from '../../src/modules/notifications/default-templates';

describe('Verification notification generation and document re-verification', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;
  let executive: Awaited<ReturnType<typeof loginAdmin>>;
  let support: Awaited<ReturnType<typeof loginAdmin>>;
  let areaId: string;
  let recipients: jest.SpyInstance;
  const templateStates: Array<{ id: string; isActive: boolean }> = [];
  const subject = () => onboardWorker(api, { areaIds: [areaId], previousEmployer: true });
  const V = '/api/v1/workers/me/verification';
  const A = '/api/v1/admin/verification/checks';
  const events = async (workerId: string) =>
    (
      await api.prisma.outboxEvent.findMany({
        where: { payload: { path: ['params', 'workerId'], equals: workerId } },
      })
    ).map((row) => row.payload as { event: string; params: Record<string, string> });
  const dispatch = async () => {
    for (let i = 0; i < 20; i++)
      if ((await api.app.get(NotificationsService).dispatchOutbox()).events === 0) return;
    throw new Error('Outbox did not drain');
  };
  beforeAll(async () => {
    api = await createApiApp();
    admin = await loginAdmin(api);
    executive = await loginAdmin(api, 'VERIFICATION_EXECUTIVE');
    support = await loginAdmin(api, 'SUPPORT_EXECUTIVE');
    areaId = (await createArea(api, admin)).id;
    await setRequiredChecks(api, admin, ['IDENTITY']);
    recipients = jest
      .spyOn(api.users, 'findActiveAdminIdsByRoles')
      .mockImplementation(async (roles, tx) => {
        // Restore real role lookup for this isolated fixture; production suppresses staff fan-out in NODE_ENV=test.
        const found = await api.app.get(UsersRepository).findActiveAdminIdsByRoles(roles, tx);
        return found.filter((id) => [admin.userId, executive.userId, support.userId].includes(id));
      });
    // Own only the templates this suite exercises; do not seed unrelated events into another suite's fixture.
    for (const t of [
      ...DEFAULT_IN_APP_TEMPLATES.filter((t) =>
        [
          'CHECK_SUBMITTED',
          'DOCUMENTS_SUBMITTED',
          'RECHECK_DUE',
          'VERIFICATION_RECHECK_REQUESTED',
        ].includes(t.event),
      ).map((t) => ({ ...t, channel: 'IN_APP' as const })),
      { ...RECHECK_REQUEST_TEMPLATE, channel: 'PUSH' as const },
    ]) {
      const key = { eventCode: t.event, channel: t.channel, language: 'en' };
      const existing = await api.prisma.notificationTemplate.findUnique({
        where: { eventCode_channel_language: key },
      });
      if (existing) {
        templateStates.push({ id: existing.id, isActive: existing.isActive });
        await api.prisma.notificationTemplate.update({
          where: { id: existing.id },
          data: { isActive: true },
        });
      } else {
        const created = await api.prisma.notificationTemplate.create({
          data: { ...key, title: t.title, body: t.body, isActive: true },
        });
        templateStates.push({ id: created.id, isActive: false });
      }
    }
  });
  afterAll(async () => {
    recipients?.mockRestore();
    for (const state of templateStates)
      await api.prisma.notificationTemplate.update({
        where: { id: state.id },
        data: { isActive: state.isActive },
      });
    await api?.close();
  });

  it('does not claim documents were submitted at registration, check creation, upload or confirmation', async () => {
    const w = await subject();
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(0);
    await uploadDocument(api, w, 'IDENTITY');
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(0);
  });

  it.each(['EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT'])(
    'uses CHECK_SUBMITTED for %s without documents and suppresses retries',
    async (type) => {
      const w = await subject();
      await as(api, w).post(`${V}/checks/${type}/submit`).expect(200);
      await as(api, w).post(`${V}/checks/${type}/submit`).expect(200);
      const submitted = (await events(w.workerId)).filter((e) =>
        ['DOCUMENTS_SUBMITTED', 'CHECK_SUBMITTED'].includes(e.event),
      );
      expect(submitted.map((e) => e.event)).toEqual(['CHECK_SUBMITTED']);
      await dispatch();
      const inbox = await as(api, executive)
        .get('/api/v1/notifications')
        .query({ limit: 100 })
        .expect(200);
      expect(inbox.body.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'CHECK_SUBMITTED',
            route: { type: 'verification', id: w.workerId },
          }),
        ]),
      );
      const forbidden = await api.prisma.notification.count({
        where: {
          recipientUserId: support.userId,
          params: { path: ['workerId'], equals: w.workerId },
        },
      });
      expect(forbidden).toBe(0);
    },
  );

  it.each([
    'IDENTITY',
    'ADDRESS',
    'POLICE_VERIFICATION',
    'LICENSE',
    'SKILL_CERTIFICATE',
    'PREVIOUS_EMPLOYMENT',
  ])('notifies only after actual newly confirmed %s documents are submitted', async (type) => {
    const w = await (type === 'LICENSE'
      ? onboardWorker(api, { areaIds: [areaId], categoryCodes: ['DRIVER'] })
      : subject());
    await uploadDocument(api, w, type);
    await as(api, w).post(`${V}/checks/${type}/submit`).expect(200);
    await as(api, w).post(`${V}/checks/${type}/submit`).expect(200);
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(1);
  });

  it('allows replacement upload only after an explicit recheck and notifies only after new documents are submitted', async () => {
    const w = await subject();
    const checkId = await approveCheck(api, admin, w, 'IDENTITY');
    const original = await api.prisma.verificationDocument.findMany({
      where: { checkId },
      orderBy: { id: 'asc' },
    });
    const before = (await events(w.workerId)).filter(
      (e) => e.event === 'DOCUMENTS_SUBMITTED',
    ).length;
    await as(api, admin)
      .post(`${A}/${checkId}/recheck`, { remarks: 'Upload a current identity document' })
      .expect(200);
    await as(api, w)
      .put('/api/v1/auth/device-token', { token: 'fcm-' + w.workerId, platform: 'ANDROID' })
      .expect(204);
    await dispatch();
    const workerInbox = await as(api, w).get('/api/v1/notifications').expect(200);
    expect(workerInbox.body.data).toContainEqual(
      expect.objectContaining({
        event: 'VERIFICATION_RECHECK_REQUESTED',
        route: { type: 'verification', id: checkId },
        body: expect.stringContaining('Upload a current identity document'),
      }),
    );
    const push = await api.prisma.notification.findFirstOrThrow({
      where: {
        recipientUserId: w.userId,
        eventCode: 'VERIFICATION_RECHECK_REQUESTED',
        channel: 'PUSH',
      },
    });
    expect(await api.app.get(NotificationsService).deliver(push.id)).toBe('SENT');
    expect(api.app.get<InMemoryPushProvider>(PUSH_PROVIDER).sent).toContainEqual(
      expect.objectContaining({
        to: 'fcm-' + w.workerId,
        data: expect.objectContaining({
          checkId,
          checkType: 'IDENTITY',
          routeId: checkId,
          remarks: 'Upload a current identity document',
        }),
      }),
    );
    const workerView = await as(api, w).get(V).expect(200);
    expect(workerView.body.checks).toContainEqual(
      expect.objectContaining({
        checkType: 'IDENTITY',
        checkId,
        isRecheckRequested: true,
        recheckRequestedAt: expect.any(String),
      }),
    );
    expect(await events(w.workerId)).toContainEqual(
      expect.objectContaining({
        event: 'VERIFICATION_RECHECK_REQUESTED',
        params: expect.objectContaining({
          checkId,
          checkType: 'IDENTITY',
          remarks: 'Upload a current identity document',
        }),
      }),
    );
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(before);
    await as(api, w)
      .post(`${V}/checks/IDENTITY/documents`, { contentType: 'image/png', sizeBytes: 10 })
      .expect(201);
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(422);
    await uploadDocument(api, w, 'IDENTITY');
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(before);
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    expect(
      (await events(w.workerId)).filter((e) => e.event === 'DOCUMENTS_SUBMITTED'),
    ).toHaveLength(before + 1);
    const check = await api.prisma.workerVerificationCheck.findUniqueOrThrow({
      where: { id: checkId },
    });
    expect(check.status).toBe('SUBMITTED');
    expect(check.reviewerUserId).toBeNull();
    expect(
      await api.prisma.verificationDocument.findMany({
        where: { id: { in: original.map((d) => d.id) } },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(original);
    await dispatch();
    const inbox = await as(api, executive)
      .get('/api/v1/notifications')
      .query({ limit: 100 })
      .expect(200);
    expect(inbox.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'DOCUMENTS_SUBMITTED',
          body: expect.stringContaining('Updated documents'),
          route: { type: 'verification', id: w.workerId },
        }),
      ]),
    );
  });

  it('keeps an activated worker ACTIVE when an optional document requires re-verification', async () => {
    const w = await subject();
    await approveCheck(api, admin, w, 'IDENTITY');
    const optional = await approveCheck(api, admin, w, 'ADDRESS');
    const workerPath = '/api/v1/admin/workers/' + w.workerId;
    await as(api, admin)
      .post(workerPath + '/verification/sign-off')
      .expect(200);
    await as(api, admin)
      .post(workerPath + '/activate')
      .expect(200);
    await as(api, admin)
      .post(A + '/' + optional + '/recheck', { remarks: 'Replace address document' })
      .expect(200);
    const view = await as(api, w).get(V).expect(200);
    expect(view.body.applicationStatus).toBe('ACTIVE');
    expect(view.body.checks).toContainEqual(
      expect.objectContaining({ checkId: optional, isRecheckRequested: true }),
    );
  });

  it('keeps approved checks and ordinary claimed reviews protected from replacement uploads', async () => {
    const w = await subject();
    await uploadDocument(api, w, 'IDENTITY');
    const pending = await as(api, w)
      .post(`${V}/checks/IDENTITY/documents`, {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    const pendingKey = api.storage.issuedUploads.at(-1)!.objectKey;
    api.storage.simulateUpload(pendingKey, SAMPLE_PNG.length, SAMPLE_PNG);
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');
    await as(api, admin).post(`${A}/${checkId}/start-review`).expect(200);
    await as(api, w).post(`${V}/documents/${pending.body.documentId}/confirm`).expect(409);
    expect(
      (
        await api.prisma.verificationDocument.findUniqueOrThrow({
          where: { id: pending.body.documentId as string },
        })
      ).status,
    ).toBe('PENDING_UPLOAD');
    await as(api, w)
      .post(`${V}/checks/IDENTITY/documents`, { contentType: 'image/png', sizeBytes: 10 })
      .expect(409);
    await as(api, admin).post(`${A}/${checkId}/approve`, {}).expect(200);
    await as(api, w)
      .post(`${V}/checks/IDENTITY/documents`, { contentType: 'image/png', sizeBytes: 10 })
      .expect(409);
    await as(api, admin)
      .post(`${A}/${checkId}/recheck`, { remarks: 'A current document is required' })
      .expect(200);
    await as(api, admin).post(`${A}/${checkId}/start-review`).expect(409);
    await uploadDocument(api, w, 'IDENTITY');
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    await as(api, admin).post(`${A}/${checkId}/start-review`).expect(200);
    await as(api, w)
      .post(`${V}/checks/IDENTITY/documents`, { contentType: 'image/png', sizeBytes: 10 })
      .expect(409);
  });

  it('collapses duplicate outbox records per check/cycle/recipient, keeps new cycles and read/unread isolation', async () => {
    const w = await subject();
    const params = {
      workerId: w.workerId,
      checkId: '11111111-1111-4111-8111-111111111111',
      checkType: 'IDENTITY',
      recheckCycle: '2026-12-01:approval-one',
    };
    const outbox = api.app.get(OutboxService);
    const queue = (cycle: string) =>
      api.prisma.$transaction((tx) =>
        outbox.notify(
          {
            event: 'RECHECK_DUE',
            recipients: [w.userId, executive.userId],
            params: { ...params, recheckCycle: cycle },
          },
          tx,
        ),
      );
    await Promise.all([queue(params.recheckCycle), queue(params.recheckCycle)]);
    await dispatch();
    for (const recipientUserId of [w.userId, executive.userId])
      expect(
        await api.prisma.notification.count({
          where: {
            recipientUserId,
            eventCode: 'RECHECK_DUE',
            params: { path: ['workerId'], equals: w.workerId },
          },
        }),
      ).toBe(1);
    const inbox = await as(api, executive)
      .get('/api/v1/notifications')
      .query({ limit: 100 })
      .expect(200);
    const notification = inbox.body.data.find(
      (n: { event: string; route: { id: string } | null }) =>
        n.event === 'RECHECK_DUE' && n.route?.id === w.workerId,
    );
    expect(notification).toMatchObject({
      route: { type: 'verification', id: w.workerId },
      body: expect.stringContaining('worker'),
    });
    expect(notification.body).not.toContain('Your verification');
    await as(api, w).post(`/api/v1/notifications/${notification.id}/read`).expect(404);
    const before = await as(api, executive).get('/api/v1/notifications/unread-count').expect(200);
    await as(api, executive).post(`/api/v1/notifications/${notification.id}/read`).expect(204);
    const after = await as(api, executive).get('/api/v1/notifications/unread-count').expect(200);
    expect(after.body.count).toBe(before.body.count - 1);
    await as(api, executive).post(`/api/v1/notifications/${notification.id}/unread`).expect(204);
    await queue('2026-12-02:approval-two');
    await dispatch();
    expect(
      await api.prisma.notification.count({
        where: {
          recipientUserId: executive.userId,
          eventCode: 'RECHECK_DUE',
          params: { path: ['workerId'], equals: w.workerId },
        },
      }),
    ).toBe(2);
  });

  it('generates one reminder per due cycle under concurrent scheduler calls with executive worker routing', async () => {
    const w = await subject();
    const checkId = await approveCheck(api, admin, w, 'IDENTITY');
    await api.prisma.workerVerificationCheck.update({
      where: { id: checkId },
      data: { recheckAt: new Date('2026-12-01T00:00:00Z') },
    });
    const verification = api.app.get(VerificationService);
    await Promise.all([
      verification.notifyRecheckDue(),
      verification.notifyRecheckDue(),
      verification.notifyRecheckDue(),
    ]);
    await verification.notifyRecheckDue();
    const reminders = (await events(w.workerId)).filter((e) => e.event === 'RECHECK_DUE');
    expect(reminders).toHaveLength(1);
    expect(reminders[0].params).toMatchObject({
      workerId: w.workerId,
      checkId,
      checkType: 'IDENTITY',
      recheckCycle: expect.any(String),
    });
  });

  it('starts a new reminder cycle after a new approval even when the due date is reused', async () => {
    const w = await subject();
    const checkId = await approveCheck(api, admin, w, 'IDENTITY');
    const verification = api.app.get(VerificationService);
    const due = new Date('2026-12-01T00:00:00Z');
    await api.prisma.workerVerificationCheck.update({
      where: { id: checkId },
      data: { recheckAt: due },
    });
    await verification.notifyRecheckDue();
    await as(api, admin)
      .post(`${A}/${checkId}/recheck`, { remarks: 'Updated identity required' })
      .expect(200);
    await uploadDocument(api, w, 'IDENTITY');
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    await as(api, admin).post(`${A}/${checkId}/start-review`).expect(200);
    await as(api, admin).post(`${A}/${checkId}/approve`, {}).expect(200);
    await api.prisma.workerVerificationCheck.update({
      where: { id: checkId },
      data: { recheckAt: due },
    });
    await verification.notifyRecheckDue();
    await verification.notifyRecheckDue();
    const reminders = (await events(w.workerId)).filter((e) => e.event === 'RECHECK_DUE');
    expect(reminders).toHaveLength(2);
    expect(new Set(reminders.map((e) => e.params.recheckCycle)).size).toBe(2);
  });
});
