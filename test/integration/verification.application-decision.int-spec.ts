import '../support/env-api-integration';
import { randomUUID } from 'node:crypto';
import { OutboxService } from '../../src/common/outbox/outbox.service';
import { ApiApp, createApiApp, loginAdmin, loginAdminWithPermissions } from '../support/api-app';
import {
  as,
  checkIdOf,
  createArea,
  onboardWorker,
  setRequiredChecks,
  uploadDocument,
} from '../support/workforce';

describe('BUG-14 application rejection with real PostgreSQL/Redis', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;
  let ops: Awaited<ReturnType<typeof loginAdminWithPermissions>>;
  let areaId: string;
  const reason = 'Application information needs further clarification';
  const route = (workerId: string) => `/api/v1/admin/workers/${workerId}`;
  const worker = () => onboardWorker(api, { areaIds: [areaId], categoryCodes: ['COOK'] });

  beforeAll(async () => {
    api = await createApiApp();
    admin = await loginAdmin(api);
    ops = await loginAdminWithPermissions(api, ['worker.view', 'worker.reject']);
    await setRequiredChecks(api, admin, ['IDENTITY']);
    areaId = (await createArea(api, admin)).id;
  });
  afterAll(async () => {
    await api?.close();
  });

  it('publishes the two worker routes and compact response, without requiring KYC read permission', async () => {
    const spec = (await api.http().get('/docs/openapi.json').expect(200)).body;
    expect(
      spec.paths['/api/v1/admin/workers/{workerId}/reject'].post.responses['200'].content[
        'application/json'
      ].schema.$ref,
    ).toBe('#/components/schemas/WorkerApplicationDecisionResponse');
    expect(
      spec.paths['/api/v1/admin/workers/{workerId}/reconsider'].post.requestBody.content[
        'application/json'
      ].schema.$ref,
    ).toBe('#/components/schemas/WorkerApplicationDecisionDto');
  });

  it('rejects an applicant with zero rows, reports consistent status and records history', async () => {
    const w = await worker();
    expect(
      await api.prisma.workerVerificationCheck.count({ where: { workerId: w.workerId } }),
    ).toBe(0);
    await as(api, ops)
      .get(`${route(w.workerId)}/verification`)
      .expect(403);
    const result = await as(api, ops)
      .post(`${route(w.workerId)}/reject`, { reason: `  ${reason}  ` })
      .expect(200);
    expect(result.body).toEqual({
      workerId: w.workerId,
      applicationStatus: 'REJECTED',
      applicationRejection: { rejectedAt: expect.any(String), reason },
    });
    expect(
      await api.prisma.workerVerificationCheck.count({ where: { workerId: w.workerId } }),
    ).toBe(0);
    const own = await as(api, w).get('/api/v1/workers/me/verification').expect(200);
    expect(own.body.applicationStatus).toBe('REJECTED');
    expect(own.body.applicationRejection.reason).toBe(reason);
    const list = await as(api, ops).get('/api/v1/admin/workers').query({ limit: 100 }).expect(200);
    expect(
      list.body.data.find((item: { id: string }) => item.id === w.workerId)?.applicationStatus,
    ).toBe('REJECTED');
    const dossier = await as(api, admin)
      .get(`${route(w.workerId)}/verification`)
      .expect(200);
    expect(dossier.body.applicationStatus).toBe('REJECTED');
    const history = await as(api, admin)
      .get('/api/v1/admin/verification/history')
      .query({ search: w.workerId })
      .expect(200);
    expect(history.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'worker.reject',
          remarks: reason,
          previousStatus: 'SUBMITTED',
          newStatus: 'REJECTED',
        }),
      ]),
    );
    const audit = await api.prisma.auditLog.findFirstOrThrow({
      where: { action: 'worker.reject', entityId: w.workerId },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain(reason);
    await as(api, w)
      .post('/api/v1/workers/me/verification/checks/EMERGENCY_CONTACT/submit', {})
      .expect(409);
    await as(api, admin)
      .post(`${route(w.workerId)}/verification/sign-off`, {})
      .expect(409);
    await as(api, admin)
      .post(`${route(w.workerId)}/activate`, {})
      .expect(409);
  });

  it('enforces authorization, valid UUID and reason without creating decisions', async () => {
    const w = await worker();
    const other = await loginAdminWithPermissions(api, ['worker.view']);
    await api
      .http()
      .post(`${route(w.workerId)}/reject`)
      .send({ reason })
      .expect(401);
    await as(api, w)
      .post(`${route(w.workerId)}/reject`, { reason })
      .expect(403);
    await as(api, other)
      .post(`${route(w.workerId)}/reject`, { reason })
      .expect(403);
    await as(api, ops)
      .post(`${route(w.workerId)}/reconsider`, { reason })
      .expect(403);
    for (const body of [{}, { reason: '  ' }, { reason: 'x'.repeat(1001) }, { reason: 123 }]) {
      await as(api, ops)
        .post(`${route(w.workerId)}/reject`, body)
        .expect(400);
    }
    await as(api, ops)
      .post(`${route('invalid')}/reject`, { reason })
      .expect(400);
    await as(api, ops)
      .post(`${route(randomUUID())}/reject`, { reason })
      .expect(404);
    await as(api, admin)
      .put('/api/v1/admin/roles/OPERATIONS_ADMIN/permissions', {
        permissionCodes: ['worker.reconsider'],
      })
      .expect(422);
    expect(
      await api.prisma.workerApplicationDecision.count({ where: { workerId: w.workerId } }),
    ).toBe(0);
  });

  it('serializes identical concurrent retries into one decision, audit and outbox event', async () => {
    const w = await worker();
    const results = await Promise.all(
      [1, 2].map(() => as(api, ops).post(`${route(w.workerId)}/reject`, { reason })),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(
      await api.prisma.workerApplicationDecision.count({ where: { workerId: w.workerId } }),
    ).toBe(1);
    expect(
      await api.prisma.auditLog.count({ where: { action: 'worker.reject', entityId: w.workerId } }),
    ).toBe(1);
    const notifications = await api.prisma.outboxEvent.findMany({
      where: { payload: { path: ['recipients'], array_contains: [w.userId] } },
    });
    expect(
      notifications.filter(
        (n) => (n.payload as { event?: string }).event === 'WORKER_APPLICATION_REJECTED',
      ),
    ).toHaveLength(1);
    await as(api, ops)
      .post(`${route(w.workerId)}/reject`, { reason: 'Changed reason' })
      .expect(409);
  });

  it('rolls back the profile, decision and audit if notification enqueue fails', async () => {
    const w = await worker();
    const notify = jest
      .spyOn(api.app.get(OutboxService), 'notify')
      .mockRejectedValueOnce(new Error('BUG14 deliberate outbox failure'));
    try {
      await as(api, ops)
        .post(`${route(w.workerId)}/reject`, { reason })
        .expect(500);
    } finally {
      notify.mockRestore();
    }
    const profile = await api.prisma.workerProfile.findUniqueOrThrow({ where: { id: w.workerId } });
    expect(profile.applicationRejectedAt).toBeNull();
    expect(profile.applicationRejectionReason).toBeNull();
    expect(
      await api.prisma.workerApplicationDecision.count({ where: { workerId: w.workerId } }),
    ).toBe(0);
    expect(
      await api.prisma.auditLog.count({ where: { action: 'worker.reject', entityId: w.workerId } }),
    ).toBe(0);
  });

  it('preserves checks and documents, reconsiders as Super Admin, and retains immutable decision history', async () => {
    const w = await worker();
    await uploadDocument(api, w, 'IDENTITY');
    await as(api, w)
      .post('/api/v1/workers/me/verification/checks/EMERGENCY_CONTACT/submit', {})
      .expect(200);
    const beforeChecks = await api.prisma.workerVerificationCheck.findMany({
      where: { workerId: w.workerId },
      orderBy: { id: 'asc' },
    });
    const beforeDocuments = await api.prisma.verificationDocument.findMany({
      where: { checkId: { in: beforeChecks.map((c) => c.id) } },
    });
    await as(api, ops)
      .post(`${route(w.workerId)}/reject`, { reason })
      .expect(200);
    const reconsidered = await as(api, admin)
      .post(`${route(w.workerId)}/reconsider`, { reason: 'Applicant provided clarification' })
      .expect(200);
    expect(reconsidered.body).toEqual({
      workerId: w.workerId,
      applicationStatus: 'UNDER_REVIEW',
      applicationRejection: null,
    });
    expect(
      await api.prisma.workerVerificationCheck.findMany({
        where: { workerId: w.workerId },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(beforeChecks);
    expect(
      await api.prisma.verificationDocument.findMany({
        where: { checkId: { in: beforeChecks.map((c) => c.id) } },
      }),
    ).toEqual(beforeDocuments);
    const decisions = await api.prisma.workerApplicationDecision.findMany({
      where: { workerId: w.workerId },
      orderBy: { createdAt: 'asc' },
    });
    expect(decisions.map((d) => d.action)).toEqual(['REJECT', 'RECONSIDER']);
    await expect(
      api.prisma.workerApplicationDecision.update({
        where: { id: decisions[0].id },
        data: { reason: 'Overwrite' },
      }),
    ).rejects.toThrow();
    await as(api, admin)
      .post(`${route(w.workerId)}/reconsider`, { reason: 'Duplicate reconsideration' })
      .expect(409);
    const history = await as(api, admin)
      .get('/api/v1/admin/verification/history')
      .query({ search: w.workerId })
      .expect(200);
    expect(history.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'worker.reconsider',
          remarks: 'Applicant provided clarification',
          newStatus: 'UNDER_REVIEW',
        }),
      ]),
    );
  });

  it('does not reconsider a terminally rejected check or change the application rejection', async () => {
    const w = await worker();
    await as(api, w)
      .post('/api/v1/workers/me/verification/checks/EMERGENCY_CONTACT/submit', {})
      .expect(200);
    const checkId = await checkIdOf(api, admin, w.workerId, 'EMERGENCY_CONTACT');
    await as(api, ops)
      .post(`${route(w.workerId)}/reject`, { reason })
      .expect(200);
    await as(api, admin)
      .post(`/api/v1/admin/verification/checks/${checkId}/start-review`, {})
      .expect(200);
    await as(api, admin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reject`, {
        reasonCode: 'SUSPECTED_TAMPERING',
      })
      .expect(200);
    const result = await as(api, admin)
      .post(`${route(w.workerId)}/reconsider`, { reason: 'Attempt override' })
      .expect(422);
    expect(result.body.code).toBe('CHECK_DISQUALIFIED');
    expect(
      await api.prisma.workerApplicationDecision.count({ where: { workerId: w.workerId } }),
    ).toBe(1);
  });

  it('refuses drafts, signed-off and activated workers', async () => {
    const draft = await onboardWorker(api, { areaIds: [areaId], submit: false });
    await as(api, ops)
      .post(`${route(draft.workerId)}/reject`, { reason })
      .expect(422);
    for (const data of [
      { verificationSignedOffAt: new Date() },
      { verificationSignedOffAt: new Date(), activatedAt: new Date() },
    ]) {
      const w = await worker();
      await api.prisma.workerProfile.update({ where: { id: w.workerId }, data });
      await as(api, ops)
        .post(`${route(w.workerId)}/reject`, { reason })
        .expect(409);
    }
  });
});
