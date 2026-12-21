import '../support/env-api-integration';
import { randomUUID } from 'node:crypto';
import { ApiApp, bearer, createApiApp, loginAdmin } from '../support/api-app';
import { onboardWorker } from '../support/workforce';
import { AdminRoleCode, PermissionCode } from '../../src/modules/users/rbac.constants';
import { RbacSeedService } from '../../src/modules/users/rbac-seed.service';

const OTHER_ROLES = [
  AdminRoleCode.OPERATIONS_ADMIN,
  AdminRoleCode.VERIFICATION_EXECUTIVE,
  AdminRoleCode.SUPPORT_EXECUTIVE,
];

describe('Worker emergency contact reveal role authorization (integration)', () => {
  let api: ApiApp;
  let superAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let verificationExec: Awaited<ReturnType<typeof loginAdmin>>;
  let opsAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let supportExec: Awaited<ReturnType<typeof loginAdmin>>;

  const emptyRoles = (): Promise<unknown> =>
    api.prisma.rolePermission.deleteMany({ where: { role: { code: { in: OTHER_ROLES } } } });

  const reveal = (who: { accessToken: string } | null, workerId: string, reason: string) => {
    const req = api.http().post(`/api/v1/admin/workers/${workerId}/emergency-contact/reveal`);
    if (who) req.set('Authorization', bearer(who));
    return req.send({ reason });
  };

  beforeAll(async () => {
    api = await createApiApp();
    await emptyRoles();
    await api.app.get(RbacSeedService).ensureReferenceData();
    superAdmin = await loginAdmin(api, AdminRoleCode.SUPER_ADMIN);
    verificationExec = await loginAdmin(api, AdminRoleCode.VERIFICATION_EXECUTIVE);
    opsAdmin = await loginAdmin(api, AdminRoleCode.OPERATIONS_ADMIN);
    supportExec = await loginAdmin(api, AdminRoleCode.SUPPORT_EXECUTIVE);
  });

  afterAll(async () => {
    await emptyRoles();
    await api.close();
  });

  it('includes worker.reveal_emergency_contact in login and /users/me for VERIFICATION_EXECUTIVE and SUPER_ADMIN only', async () => {
    for (const [session, expected] of [
      [superAdmin, true],
      [verificationExec, true],
      [opsAdmin, false],
      [supportExec, false],
    ] as const) {
      const loginRes = await api
        .http()
        .post('/api/v1/auth/admin/login')
        .set('X-Forwarded-For', `10.12.${Math.floor(Math.random() * 250)}.${Date.now() % 250}`)
        .send({ email: session.email, password: session.password });
      expect(loginRes.status).toBe(200);
      const loginPerms = loginRes.body.user.permissions as string[];
      expect(loginPerms.includes(PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT)).toBe(expected);

      const meRes = await api.http().get('/api/v1/users/me').set('Authorization', bearer(session));
      expect(meRes.status).toBe(200);
      const mePerms = meRes.body.permissions as string[];
      expect(mePerms.includes(PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT)).toBe(expected);
    }
  });

  it('allows SUPER_ADMIN and VERIFICATION_EXECUTIVE, denies OPERATIONS_ADMIN and SUPPORT_EXECUTIVE, rejects unauthenticated, and audits reveals', async () => {
    const worker = await onboardWorker(api, { submit: false });
    const reason = 'Verifying emergency contact in worker dossier';

    const unauthRes = await reveal(null, worker.workerId, reason);
    expect(unauthRes.status).toBe(401);

    const opsRes = await reveal(opsAdmin, worker.workerId, reason);
    expect(opsRes.status).toBe(403);

    const supportRes = await reveal(supportExec, worker.workerId, reason);
    expect(supportRes.status).toBe(403);

    const verifierRes = await reveal(verificationExec, worker.workerId, reason);
    expect(verifierRes.status).toBe(200);
    expect(verifierRes.body).toEqual({
      name: 'Lakshmi Devi',
      mobile: '+919876543210',
      relationship: null,
    });

    const superRes = await reveal(superAdmin, worker.workerId, reason);
    expect(superRes.status).toBe(200);
    expect(superRes.body).toEqual({
      name: 'Lakshmi Devi',
      mobile: '+919876543210',
      relationship: null,
    });

    const logs = await api.prisma.auditLog.findMany({
      where: { entityId: worker.workerId, action: 'worker.emergency_contact_reveal' },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs).toHaveLength(2);
    expect(logs.map((l) => l.actorId)).toEqual([verificationExec.userId, superAdmin.userId]);
    expect(JSON.stringify(logs)).not.toContain('Lakshmi Devi');
    expect(JSON.stringify(logs)).not.toContain('9876543210');

    const missingWorkerRes = await reveal(verificationExec, randomUUID(), reason);
    expect(missingWorkerRes.status).toBe(404);
    expect(missingWorkerRes.body.code).toBe('WORKER_NOT_FOUND');

    const bare = await onboardWorker(api, { submit: false });
    await api.prisma.workerProfile.update({
      where: { id: bare.workerId },
      data: { emergencyContactName: null, emergencyContactMobile: null },
    });
    const noContactRes = await reveal(verificationExec, bare.workerId, reason);
    expect(noContactRes.status).toBe(404);
    expect(noContactRes.body.code).toBe('EMERGENCY_CONTACT_NOT_FOUND');
  });
});
