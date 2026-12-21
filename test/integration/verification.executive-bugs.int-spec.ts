import '../support/env-api-integration';
import { ApiApp, createApiApp, loginAdmin, loginAdminWithPermissions } from '../support/api-app';
import {
  approveCheck,
  as,
  checkIdOf,
  createArea,
  onboardWorker,
  setRequiredChecks,
  uploadDocument,
} from '../support/workforce';
import {
  AdminRoleCode,
  DEFAULT_ROLE_PERMISSIONS,
  PermissionCode,
} from '../../src/modules/users/rbac.constants';

const A = '/api/v1/admin/verification';
const V = '/api/v1/workers/me/verification';
const W = '/api/v1/admin/workers';

describe('Verification Executive Bugs 001-042 (integration)', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;
  let areaId: string;
  let exec: Awaited<ReturnType<typeof loginAdminWithPermissions>>;

  beforeAll(async () => {
    api = await createApiApp();
    admin = await loginAdmin(api);
    areaId = (await createArea(api, admin)).id;
    exec = await loginAdminWithPermissions(api, [
      ...DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.VERIFICATION_EXECUTIVE],
    ]);
    await setRequiredChecks(api, admin, ['IDENTITY']);
  }, 60_000);

  afterAll(async () => {
    await setRequiredChecks(api, admin, []);
    await api.close();
  });

  it('BUG-013 & BUG-009/031: recheck -> replacement upload -> submit -> requires start-review -> approve, preserving document history and distinct IDs', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await approveCheck(api, admin, w, 'IDENTITY');
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');

    // Admin requests re-verification -> IN_REVIEW, unclaimed
    const rechecked = await as(api, exec)
      .post(`${A}/checks/${checkId}/recheck`, { remarks: 'Please upload clearer ID front' })
      .expect(200);
    const recheckedCheck = rechecked.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'IDENTITY',
    );
    expect(recheckedCheck.status).toBe('IN_REVIEW');
    expect(recheckedCheck.isRecheckRequested).toBe(true);
    expect(recheckedCheck.reviewerUserId).toBeNull();

    // BUG-013 exact error when frontend skips start-review before approve
    const unClaimedApprove = await as(api, exec)
      .post(`${A}/checks/${checkId}/approve`, { remarks: 'Looks good' })
      .expect(409);
    expect(unClaimedApprove.body.code).toBe('CHECK_NOT_ASSIGNED_TO_YOU');
    expect(unClaimedApprove.body.message).toBe(
      'Claim this check (start-review) before acting on it',
    );

    // Worker uploads replacement document and submits
    await uploadDocument(api, w, 'IDENTITY');
    const submitted = await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    const submittedCheck = submitted.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'IDENTITY',
    );
    expect(submittedCheck.status).toBe('SUBMITTED');
    expect(submittedCheck.isRecheckRequested).toBe(false);
    expect(submittedCheck.documents).toHaveLength(2);
    expect(new Set((submittedCheck.documents as Array<{ id: string }>).map((d) => d.id)).size).toBe(
      2,
    );

    // Still cannot approve SUBMITTED without start-review
    await as(api, exec)
      .post(`${A}/checks/${checkId}/approve`, { remarks: 'Looks good' })
      .expect(409);

    // Claim via start-review, then approve
    await as(api, exec).post(`${A}/checks/${checkId}/start-review`).expect(200);
    const approved = await as(api, exec)
      .post(`${A}/checks/${checkId}/approve`, { remarks: 'Replacement verified' })
      .expect(200);
    const approvedCheck = approved.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'IDENTITY',
    );
    expect(approvedCheck.status).toBe('APPROVED');
    expect(approvedCheck.documents).toHaveLength(2);
    expect(
      approvedCheck.documents.every(
        (d: { checkId: string; checkType: string; documentType: string }) =>
          d.checkId === checkId && d.checkType === 'IDENTITY' && d.documentType === 'IDENTITY',
      ),
    ).toBe(true);
  });

  it('BUG-032 & BUG-042: distinguishes REQUIRED, OPTIONAL, and NOT_APPLICABLE applicability by worker role', async () => {
    const nonDriver = await onboardWorker(api, {
      areaIds: [areaId],
      categoryCodes: ['HOUSE_MAID'],
    });
    const nonDriverDossier = await as(api, exec)
      .get(`${W}/${nonDriver.workerId}/verification`)
      .expect(200);
    const ndChecks = nonDriverDossier.body.checks as Array<{
      checkType: string;
      required: boolean;
      applicability: string;
    }>;
    expect(ndChecks.find((c) => c.checkType === 'IDENTITY')?.applicability).toBe('REQUIRED');
    expect(ndChecks.find((c) => c.checkType === 'SKILL_CERTIFICATE')?.applicability).toBe(
      'OPTIONAL',
    );
    expect(ndChecks.find((c) => c.checkType === 'LICENSE')?.applicability).toBe('NOT_APPLICABLE');

    const driver = await onboardWorker(api, {
      areaIds: [areaId],
      categoryCodes: ['DRIVER', 'BABYSITTER'],
    });
    const driverDossier = await as(api, exec)
      .get(`${W}/${driver.workerId}/verification`)
      .expect(200);
    const dChecks = driverDossier.body.checks as Array<{
      checkType: string;
      required: boolean;
      applicability: string;
    }>;
    expect(dChecks.find((c) => c.checkType === 'LICENSE')?.applicability).toBe('REQUIRED');
    expect(dChecks.find((c) => c.checkType === 'SKILL_CERTIFICATE')?.applicability).toBe(
      'OPTIONAL',
    );
  });

  it('BUG-010, BUG-040 & BUG-041: Verification Executive is denied sign-off, application reject, reconsider, and check reopen', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await approveCheck(api, admin, w, 'IDENTITY');
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');

    await as(api, exec).post(`${W}/${w.workerId}/verification/sign-off`, {}).expect(403);
    await as(api, exec)
      .post(`${W}/${w.workerId}/reject`, { reason: 'Incomplete profile details' })
      .expect(403);
    await as(api, exec)
      .post(`${W}/${w.workerId}/reconsider`, { reason: 'Reconsider application' })
      .expect(403);
    await as(api, exec)
      .post(`${A}/checks/${checkId}/reopen`, { reason: 'Reopen check' })
      .expect(403);
  });

  it('BUG-011, BUG-015 & BUG-038: rejects numeric-only descriptive remarks while accepting mixed and Unicode text', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await uploadDocument(api, w, 'IDENTITY');
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');
    await as(api, exec).post(`${A}/checks/${checkId}/start-review`).expect(200);

    // Numeric-only remarks rejected on OTHER rejection and notes
    await as(api, exec)
      .post(`${A}/checks/${checkId}/reject`, { reasonCode: 'OTHER', remarks: '12345' })
      .expect(400);
    await as(api, exec)
      .post(`${A}/checks/${checkId}/notes`, { kind: 'CALL', body: '987654' })
      .expect(400);

    // Mixed and Unicode text accepted
    await as(api, exec)
      .post(`${A}/checks/${checkId}/notes`, {
        kind: 'CALL',
        body: 'Ref 123 verified — दस्तावेज़ स्पष्ट नहीं है',
      })
      .expect(200);
    await as(api, exec)
      .post(`${A}/checks/${checkId}/reject`, {
        reasonCode: 'OTHER',
        remarks: 'ID 2026 mismatch — పత్రం స్పష్టంగా లేదు',
      })
      .expect(200);

    // Numeric-only recheck & application reject rejected
    const w2 = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await approveCheck(api, admin, w2, 'IDENTITY');
    const check2 = await checkIdOf(api, admin, w2.workerId, 'IDENTITY');
    await as(api, exec).post(`${A}/checks/${check2}/recheck`, { remarks: '99999' }).expect(400);
    await as(api, admin).post(`${W}/${w2.workerId}/reject`, { reason: '12345' }).expect(400);
  });

  it('BUG-007/014/018/020/026/029/034 & BUG-028/033: supports RECHECK_DUE queue, roster applicationStatus/recheckDue filters, and REJECTED history', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await approveCheck(api, admin, w, 'IDENTITY');
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');

    // Mark IDENTITY check recheckAt to past date to simulate RECHECK_DUE
    await api.prisma.workerVerificationCheck.update({
      where: { id: checkId },
      data: { recheckAt: new Date('2020-01-01T00:00:00.000Z') },
    });

    const queueDue = await as(api, exec)
      .get(`${A}/queue?status=RECHECK_DUE&search=${w.workerId}&limit=20`)
      .expect(200);
    expect(queueDue.body.data.some((c: { checkId: string }) => c.checkId === checkId)).toBe(true);

    const rosterDue = await as(api, exec)
      .get(`${W}?recheckDue=true&search=${w.workerId}&limit=20`)
      .expect(200);
    expect(rosterDue.body.data.some((row: { id: string }) => row.id === w.workerId)).toBe(true);

    // Application rejection on a pending (un-signed-off) worker appears in roster applicationStatus=REJECTED and history status=REJECTED
    const wPending = await onboardWorker(api, {
      areaIds: [areaId],
      categoryCodes: ['HOUSE_MAID'],
    });
    const ops = await loginAdminWithPermissions(api, [
      PermissionCode.WORKER_VIEW,
      PermissionCode.WORKER_REJECT,
    ]);
    await as(api, ops)
      .post(`${W}/${wPending.workerId}/reject`, { reason: 'Address discrepancy in dossier' })
      .expect(200);

    const rejectedRoster = await as(api, exec)
      .get(`${W}?applicationStatus=REJECTED&search=${wPending.workerId}&limit=20`)
      .expect(200);
    expect(
      rejectedRoster.body.data.some((row: { id: string }) => row.id === wPending.workerId),
    ).toBe(true);

    const rejectedHistory = await as(api, exec)
      .get(`${A}/history?status=REJECTED&search=${wPending.workerId}&limit=20`)
      .expect(200);
    expect(
      rejectedHistory.body.data.some(
        (h: { workerId: string; newStatus: string; remarks: string | null }) =>
          h.workerId === wPending.workerId &&
          h.newStatus === 'REJECTED' &&
          h.remarks === 'Address discrepancy in dossier',
      ),
    ).toBe(true);
  });

  it('BUG-037: sequential check approvals complete reliably and atomically', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await uploadDocument(api, w, 'IDENTITY');
    await uploadDocument(api, w, 'ADDRESS');
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    await as(api, w).post(`${V}/checks/ADDRESS/submit`).expect(200);

    const idCheck = await checkIdOf(api, admin, w.workerId, 'IDENTITY');
    const addrCheck = await checkIdOf(api, admin, w.workerId, 'ADDRESS');

    await as(api, exec).post(`${A}/checks/${idCheck}/start-review`).expect(200);
    await as(api, exec).post(`${A}/checks/${addrCheck}/start-review`).expect(200);

    await as(api, exec)
      .post(`${A}/checks/${idCheck}/approve`, { remarks: 'Identity approved' })
      .expect(200);
    const second = await as(api, exec)
      .post(`${A}/checks/${addrCheck}/approve`, { remarks: 'Address approved' })
      .expect(200);

    expect(
      second.body.checks.find((c: { checkType: string }) => c.checkType === 'IDENTITY')?.status,
    ).toBe('APPROVED');
    expect(
      second.body.checks.find((c: { checkType: string }) => c.checkType === 'ADDRESS')?.status,
    ).toBe('APPROVED');
  });

  it('Issue 1: blocks premature start-review during open recheck, tracks replacementDocument and counts', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await approveCheck(api, admin, w, 'IDENTITY');
    const checkId = await checkIdOf(api, admin, w.workerId, 'IDENTITY');

    await as(api, exec)
      .post(`${A}/checks/${checkId}/recheck`, { remarks: 'Upload clearer ID' })
      .expect(200);

    // Admin cannot prematurely claim while worker replacement upload is pending
    const earlyClaim = await as(api, exec).post(`${A}/checks/${checkId}/start-review`).expect(409);
    expect(earlyClaim.body.code).toBe('INVALID_TRANSITION');

    // Worker uploads replacement document without submitting yet -> replacementDocument populated
    await uploadDocument(api, w, 'IDENTITY');
    const beforeSubmit = await as(api, exec).get(`${W}/${w.workerId}/verification`).expect(200);
    const pendingCheck = beforeSubmit.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'IDENTITY',
    );
    expect(pendingCheck.isRecheckRequested).toBe(true);
    expect(pendingCheck.submissionCount).toBe(1);
    expect(pendingCheck.rejectionCount).toBe(0);
    expect(pendingCheck.claimedAt).toBeNull();
    expect(pendingCheck.claimedBy).toBeNull();
    expect(pendingCheck.currentDocument).not.toBeNull();
    expect(pendingCheck.replacementDocument).not.toBeNull();
    expect(pendingCheck.replacementDocument.id).not.toBe(pendingCheck.currentDocument.id);

    // Worker submits replacement -> admin can now claim and approve
    await as(api, w).post(`${V}/checks/IDENTITY/submit`).expect(200);
    const claimed = await as(api, exec).post(`${A}/checks/${checkId}/start-review`).expect(200);
    const claimedCheck = claimed.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'IDENTITY',
    );
    expect(claimedCheck.isRecheckRequested).toBe(false);
    expect(claimedCheck.submissionCount).toBe(2);
    expect(claimedCheck.claimedBy).toBe(exec.userId);
    expect(claimedCheck.claimedAt).not.toBeNull();
    expect(claimedCheck.replacementDocument).toBeNull();

    await as(api, exec)
      .post(`${A}/checks/${checkId}/approve`, { remarks: 'Replacement approved' })
      .expect(200);
  });

  it('Issues 2 & 3: enforces role-based KYC applicability on worker upload/submit and admin view', async () => {
    const nonDriver = await onboardWorker(api, {
      areaIds: [areaId],
      categoryCodes: ['HOUSE_MAID'],
    });
    const nonDriverRes = await as(api, exec)
      .get(`${W}/${nonDriver.workerId}/verification`)
      .expect(200);
    const nonDriverLicense = nonDriverRes.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'LICENSE',
    );
    expect(nonDriverLicense.applicability).toBe('NOT_APPLICABLE');
    expect(nonDriverLicense.required).toBe(false);

    const uploadBlocked = await as(api, nonDriver)
      .post(`${V}/checks/LICENSE/documents`, {
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      })
      .expect(422);
    expect(uploadBlocked.body.code).toBe('CHECK_NOT_APPLICABLE');

    const submitBlocked = await as(api, nonDriver).post(`${V}/checks/LICENSE/submit`).expect(422);
    expect(submitBlocked.body.code).toBe('CHECK_NOT_APPLICABLE');

    const driver = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['DRIVER'] });
    const driverRes = await as(api, exec).get(`${W}/${driver.workerId}/verification`).expect(200);
    const driverLicense = driverRes.body.checks.find(
      (c: { checkType: string }) => c.checkType === 'LICENSE',
    );
    expect(driverLicense.applicability).toBe('REQUIRED');
    expect(driverLicense.required).toBe(true);
  });

  it('Issue 4: persists and reveals emergency contact relationship separately from previous employer', async () => {
    const w = await onboardWorker(api, { areaIds: [areaId], categoryCodes: ['HOUSE_MAID'] });
    await as(api, w)
      .patch('/api/v1/workers/me', {
        emergencyContact: {
          name: 'Sita Devi',
          mobile: '9876500001',
          relationship: 'Sister',
        },
        previousEmployer: {
          name: 'Rohan Mehta',
          mobile: '9876500002',
          durationMonths: 12,
        },
      })
      .expect(200);

    const revealed = await as(api, exec)
      .post(`${W}/${w.workerId}/emergency-contact/reveal`, {
        reason: 'Verify emergency contact relationship',
      })
      .expect(200);
    expect(revealed.body).toEqual({
      name: 'Sita Devi',
      mobile: '+919876500001',
      relationship: 'Sister',
    });

    const detail = await as(api, exec).get(`${W}/${w.workerId}`).expect(200);
    expect(detail.body.hasEmergencyContact).toBe(true);
    expect(detail.body.emergencyContact).toBeNull();
    expect(detail.body.previousEmployer.name).toBe('Rohan Mehta');
  });
});
