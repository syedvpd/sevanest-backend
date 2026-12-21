import '../support/env-api-integration';
import { RbacSeedService } from '../../src/modules/users/rbac-seed.service';
import { AdminRoleCode } from '../../src/modules/users/rbac.constants';
import { ApiApp, createApiApp, loginAdmin } from '../support/api-app';
import { as, checkIdOf, createArea, onboardWorker, uploadDocument } from '../support/workforce';

const A = '/api/v1/admin/verification';

/** BUG-24: actual default roles, real HTTP guards, and disposable verification records only. */
describe('Verification default-role authorization (BUG-24 integration)', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;
  let operations: Awaited<ReturnType<typeof loginAdmin>>;
  let areaId: string;
  let seededRoles: string[] = [];

  beforeAll(async () => {
    api = await createApiApp();
    const seeded = await api.app.get(RbacSeedService).ensureReferenceData();
    seededRoles = seeded.rolesGivenDefaults;
    admin = await loginAdmin(api);
    operations = await loginAdmin(api, AdminRoleCode.OPERATIONS_ADMIN);
    areaId = (await createArea(api, admin)).id;
  });

  afterAll(async () => {
    if (!api) return;
    // Restore only the previously empty default-role mappings this fixture populated.
    await api.prisma.rolePermission.deleteMany({
      where: { role: { code: { in: seededRoles } } },
    });
    await api.close();
  });

  const submittedIdentity = async () => {
    const worker = await onboardWorker(api, { areaIds: [areaId] });
    const documentId = await uploadDocument(api, worker, 'IDENTITY');
    await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/submit')
      .expect(200);
    const checkId = await checkIdOf(api, admin, worker.workerId, 'IDENTITY');
    return { worker, documentId, checkId };
  };

  it('denies Operations Admin independently in submitted, claimed and approved states without changing records', async () => {
    const { worker, documentId, checkId } = await submittedIdentity();
    const state = async () => ({
      check: await api.prisma.workerVerificationCheck.findUniqueOrThrow({ where: { id: checkId } }),
      worker: await api.prisma.workerProfile.findUniqueOrThrow({ where: { id: worker.workerId } }),
      document: await api.prisma.verificationDocument.findUniqueOrThrow({
        where: { id: documentId },
      }),
      events: await api.prisma.workerVerificationEvent.count({ where: { checkId } }),
      notes: await api.prisma.workerVerificationNote.count({ where: { checkId } }),
      businessAudits: await api.prisma.auditLog.count({
        where: { entityId: { in: [checkId, documentId] } },
      }),
      outbox: await api.prisma.outboxEvent.count(),
    });
    for (const status of ['SUBMITTED', 'IN_REVIEW', 'APPROVED']) {
      const before = await state();
      expect(before.check.status).toBe(status);
      for (const [action, body] of [
        ['start-review', {}],
        ['approve', {}],
        ['reject', { reasonCode: 'BLURRY_IMAGE' }],
        ['recheck', { remarks: 'Fixture re-verification request' }],
        ['release-review', { reason: 'Fixture release request' }],
        ['notes', { kind: 'REVIEW', body: 'Fixture note' }],
      ] as const) {
        const denied = await as(api, operations).post(`${A}/checks/${checkId}/${action}`, body);
        expect(denied.status).toBe(403);
        expect(denied.body.code).toBe('FORBIDDEN');
      }
      await as(api, operations).get(`${A}/documents/${documentId}/link`).expect(403);
      await as(api, operations)
        .put(`${A}/checks/${checkId}/document-details`, { number: '1234' })
        .expect(403);
      await as(api, operations)
        .get(`/api/v1/admin/workers/${worker.workerId}/verification`)
        .expect(403);
      expect(await state()).toEqual(before);
      if (status === 'SUBMITTED') {
        await as(api, admin).post(`${A}/checks/${checkId}/start-review`).expect(200);
      } else if (status === 'IN_REVIEW') {
        await as(api, admin).post(`${A}/checks/${checkId}/approve`).expect(200);
      }
    }
  });

  it.each([
    AdminRoleCode.VERIFICATION_EXECUTIVE,
    AdminRoleCode.VERIFICATION_SUPERVISOR,
    AdminRoleCode.SUPER_ADMIN,
  ])('retains document access, claiming, decisions and recheck for %s', async (role) => {
    const reviewer = await loginAdmin(api, role);
    const { worker, documentId, checkId } = await submittedIdentity();
    const link = await as(api, reviewer).get(`${A}/documents/${documentId}/link`).expect(200);
    expect(link.body.url).toEqual(expect.any(String));
    await as(api, reviewer).post(`${A}/checks/${checkId}/start-review`).expect(200);
    await as(api, reviewer).post(`${A}/checks/${checkId}/approve`).expect(200);
    await as(api, reviewer)
      .post(`${A}/checks/${checkId}/recheck`, { remarks: 'Fixture recheck request' })
      .expect(200);
    await uploadDocument(api, worker, 'IDENTITY');
    await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/submit')
      .expect(200);
    await as(api, reviewer).post(`${A}/checks/${checkId}/start-review`).expect(200);
    await as(api, reviewer)
      .post(`${A}/checks/${checkId}/reject`, { reasonCode: 'BLURRY_IMAGE' })
      .expect(200);
    expect(
      (await api.prisma.workerVerificationCheck.findUniqueOrThrow({ where: { id: checkId } }))
        .status,
    ).toBe('REJECTED');
  });

  it('preserves Operations Admin reassignment without granting decision or document access', async () => {
    const reviewer = await loginAdmin(api, AdminRoleCode.VERIFICATION_EXECUTIVE);
    const { checkId } = await submittedIdentity();
    await as(api, admin).post(`${A}/checks/${checkId}/start-review`).expect(200);
    await as(api, operations)
      .post(`${A}/checks/${checkId}/reassign-review`, {
        reviewerUserId: reviewer.userId,
        reason: 'Fixture supervisor coordination',
      })
      .expect(200);
    await as(api, reviewer).post(`${A}/checks/${checkId}/approve`).expect(200);
  });
});
