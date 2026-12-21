import '../support/env-api-integration';
import { ApiApp, createApiApp, loginAdmin, loginAdminWithPermissions } from '../support/api-app';
import { as, createArea, onboardWorker } from '../support/workforce';
import { AdminRoleCode, DEFAULT_ROLE_PERMISSIONS } from '../../src/modules/users/rbac.constants';

const W = '/api/v1/workers/me/emergency-contact-requests';
const A = '/api/v1/admin/emergency-contact-requests';

describe('Emergency Contact Update Requests (integration)', () => {
  let api: ApiApp;
  let superAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let supportExec: Awaited<ReturnType<typeof loginAdminWithPermissions>>;
  let supportExec2: Awaited<ReturnType<typeof loginAdminWithPermissions>>;
  let verifier: Awaited<ReturnType<typeof loginAdminWithPermissions>>;
  let areaId: string;

  beforeAll(async () => {
    api = await createApiApp();
    superAdmin = await loginAdmin(api);
    areaId = (await createArea(api, superAdmin)).id;
    supportExec = await loginAdminWithPermissions(api, [
      ...DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.SUPPORT_EXECUTIVE],
    ]);
    supportExec2 = await loginAdminWithPermissions(api, [
      ...DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.SUPPORT_EXECUTIVE],
    ]);
    verifier = await loginAdminWithPermissions(api, [
      ...DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.VERIFICATION_EXECUTIVE],
    ]);
  }, 60_000);

  afterAll(async () => {
    await api.close();
  });

  it('worker submits request, prevents duplicates and own-mobile, support reviews, remarks, and approves -> updates profile + notifies + audits', async () => {
    const worker = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });

    // Own mobile rejected
    const ownMobile = worker.mobile.replace(/^\+91/, '');
    await as(api, worker)
      .post(W, { name: 'Self Contact', mobile: ownMobile, relationship: 'Self' })
      .expect(400);

    // Valid submission
    const created = await as(api, worker)
      .post(W, {
        name: 'Kavita Sharma',
        mobile: '9876540001',
        relationship: 'Sister',
        reason: 'Changed emergency number',
      })
      .expect(201);
    expect(created.body.status).toBe('SUBMITTED');
    expect(created.body.requestedContact).toEqual({
      name: 'Kavita Sharma',
      mobile: '+919876540001',
      relationship: 'Sister',
    });
    const requestId = created.body.id as string;

    // Duplicate open request rejected
    const dup = await as(api, worker)
      .post(W, { name: 'Another Person', mobile: '9876540002' })
      .expect(409);
    expect(dup.body.code).toBe('EMERGENCY_CONTACT_REQUEST_ALREADY_OPEN');

    // Worker can list own requests
    const myList = await as(api, worker).get(W).expect(200);
    expect(myList.body.data.some((r: { id: string }) => r.id === requestId)).toBe(true);

    // Support Executive lists, filters, and views detail
    const adminList = await as(api, supportExec)
      .get(`${A}?status=SUBMITTED&search=Kavita`)
      .expect(200);
    expect(adminList.body.data.some((r: { id: string }) => r.id === requestId)).toBe(true);

    // Start review -> IN_REVIEW; second reviewer blocked
    const reviewed = await as(api, supportExec)
      .post(`${A}/${requestId}/start-review`, {})
      .expect(200);
    expect(reviewed.body.status).toBe('IN_REVIEW');
    expect(reviewed.body.reviewerUserId).toBe(supportExec.userId);

    const otherReviewer = await as(api, supportExec2)
      .post(`${A}/${requestId}/start-review`, {})
      .expect(409);
    expect(otherReviewer.body.code).toBe('REQUEST_CLAIMED_BY_OTHER_REVIEWER');

    // Add remarks
    const remarked = await as(api, supportExec)
      .post(`${A}/${requestId}/remarks`, { remarks: 'Verified with worker over call' })
      .expect(200);
    expect(remarked.body.remarks).toBe('Verified with worker over call');

    // Approve -> COMPLETED & updates worker profile
    const approved = await as(api, supportExec)
      .post(`${A}/${requestId}/approve`, { remarks: 'Approved after phone verification' })
      .expect(200);
    expect(approved.body.status).toBe('COMPLETED');
    expect(approved.body.history.map((h: { action: string }) => h.action)).toEqual([
      'SUBMITTED',
      'REVIEW_STARTED',
      'REMARK_ADDED',
      'APPROVED',
      'COMPLETED',
    ]);

    const workerProfile = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(workerProfile.body.emergencyContact).toEqual({
      name: 'Kavita Sharma',
      mobile: '+919876540001',
      relationship: 'Sister',
    });

    // Worker notification outbox event queued
    const outbox = await api.prisma.outboxEvent.findMany({
      where: { topic: 'notification' },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    expect(
      outbox.some(
        (e) =>
          (e.payload as { event?: string; params?: { requestId?: string } }).event ===
            'EMERGENCY_CONTACT_UPDATE_APPROVED' &&
          (e.payload as { params?: { requestId?: string } }).params?.requestId === requestId,
      ),
    ).toBe(true);
  });

  it('rejects with mandatory reason without modifying profile, then Super Admin overrides to APPROVE and enforces RBAC', async () => {
    const worker = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    const beforeProfile = await as(api, worker).get('/api/v1/workers/me').expect(200);

    const created = await as(api, worker)
      .post(W, {
        name: 'Meena Devi',
        mobile: '9876540009',
        relationship: 'Mother',
      })
      .expect(201);
    const requestId = created.body.id as string;

    // Missing rejection reason -> 400
    await as(api, supportExec).post(`${A}/${requestId}/reject`, {}).expect(400);

    // Valid rejection -> REJECTED, profile unchanged
    const rejected = await as(api, supportExec)
      .post(`${A}/${requestId}/reject`, {
        rejectionReason: 'Number unreachable during verification',
      })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.rejectionReason).toBe('Number unreachable during verification');

    const afterRejectProfile = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(afterRejectProfile.body.emergencyContact).toEqual(beforeProfile.body.emergencyContact);

    // Support Executive & Verification Executive RBAC checks
    await as(api, verifier).get(A).expect(403);
    await as(api, supportExec)
      .post(`${A}/${requestId}/override`, {
        decision: 'APPROVE',
        justification: 'Support exec cannot override',
      })
      .expect(403);

    // Super Admin override -> COMPLETED & updates profile
    const overridden = await as(api, superAdmin)
      .post(`${A}/${requestId}/override`, {
        decision: 'APPROVE',
        justification: 'Super Admin verified via alternate document',
      })
      .expect(200);
    expect(overridden.body.status).toBe('COMPLETED');
    expect(overridden.body.overriddenByUserId).toBe(superAdmin.userId);
    expect(overridden.body.overrideReason).toBe('Super Admin verified via alternate document');

    const afterOverrideProfile = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(afterOverrideProfile.body.emergencyContact).toEqual({
      name: 'Meena Devi',
      mobile: '+919876540009',
      relationship: 'Mother',
    });
  });
});
