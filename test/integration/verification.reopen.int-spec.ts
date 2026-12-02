import '../support/env-api-integration';
import { ApiApp, createApiApp, loginAdmin, loginAdminWithPermissions } from '../support/api-app';
import { as, createArea, onboardWorker, setRequiredChecks } from '../support/workforce';
import { SAMPLE_PNG } from '../support/images';

describe('Verification Reopen — Super Admin Only (integration)', () => {
  let api: ApiApp;
  let superAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let area: { id: string };

  beforeAll(async () => {
    api = await createApiApp();
    superAdmin = await loginAdmin(api);
    await setRequiredChecks(api, superAdmin, ['IDENTITY']);
    area = await createArea(api, superAdmin, {
      name: `ReopenArea-${Date.now()}`,
      city: 'Hyderabad',
    });
  });

  afterAll(async () => {
    await api.close();
  });

  async function submitAndReject(reasonCode: string, remarks?: string) {
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['COOK'] });
    const req = await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/documents', {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    const key = api.storage.issuedUploads.at(-1)!.objectKey;
    api.storage.simulateUpload(key, SAMPLE_PNG.length, SAMPLE_PNG);
    await as(api, worker)
      .post(`/api/v1/workers/me/verification/documents/${req.body.documentId}/confirm`)
      .expect(200);
    await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/submit', {})
      .expect(200);

    const dossier = await as(api, superAdmin)
      .get(`/api/v1/admin/workers/${worker.workerId}/verification`)
      .expect(200);
    const checkId = (dossier.body.checks as Array<{ checkType: string; checkId: string }>).find(
      (c) => c.checkType === 'IDENTITY',
    )!.checkId;

    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/start-review`)
      .expect(200);
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reject`, {
        reasonCode,
        ...(remarks ? { remarks } : {}),
      })
      .expect(200);

    return { worker, checkId, documentId: req.body.documentId as string };
  }

  it('allows SUPER_ADMIN to reopen a non-terminal rejected check, preserves history/documents, and returns it to queue', async () => {
    const { worker, checkId, documentId } = await submitAndReject(
      'BLURRY_IMAGE',
      'Original blur rejection',
    );
    const verifier = await loginAdminWithPermissions(api, [
      'worker.view',
      'verification.review',
      'verification.decide',
    ]);
    const ops = await loginAdminWithPermissions(api, ['worker.view', 'verification.signoff']);
    const support = await loginAdminWithPermissions(api, ['support.view', 'support.manage']);

    // Non-Super-Admin roles get 403 FORBIDDEN
    for (const actor of [verifier, ops, support]) {
      await as(api, actor)
        .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, {
          reason: 'Should be forbidden',
        })
        .expect(403);
    }

    // Cannot assign verification.reopen to another role
    await as(api, superAdmin)
      .put('/api/v1/admin/roles/VERIFICATION_EXECUTIVE/permissions', {
        permissionCodes: ['worker.view', 'verification.review', 'verification.reopen'],
      })
      .expect(422);

    // Blank reason rejected
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, { reason: '   ' })
      .expect(400);

    // Unknown checkId -> 404
    await as(api, superAdmin)
      .post('/api/v1/admin/verification/checks/00000000-0000-7000-8000-000000000000/reopen', {
        reason: 'Missing check',
      })
      .expect(404);

    // Super Admin reopens check
    const reopened = await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, {
        reason: 'Administrative reconsideration approved',
      })
      .expect(200);

    const check = (reopened.body.checks as Array<Record<string, unknown>>).find(
      (c) => c.checkId === checkId,
    )!;
    expect(check.status).toBe('SUBMITTED');
    expect(check.reviewerUserId).toBeNull();
    expect(check.claimedAt).toBeNull();
    expect((check.documents as Array<{ id: string }>).map((d) => d.id)).toContain(documentId);

    const history = check.history as Array<{
      fromStatus: string;
      toStatus: string;
      remarks: string | null;
    }>;
    expect(history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromStatus: 'IN_REVIEW',
          toStatus: 'REJECTED',
          remarks: 'Original blur rejection',
        }),
        expect.objectContaining({
          fromStatus: 'REJECTED',
          toStatus: 'SUBMITTED',
          remarks: 'Administrative reconsideration approved',
        }),
      ]),
    );

    // Duplicate reopen -> 409 INVALID_TRANSITION
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, {
        reason: 'Duplicate reopen',
      })
      .expect(409);

    // Verification Executive can now claim and approve from the queue
    await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/start-review`)
      .expect(200);
    const approved = await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/approve`, {
        remarks: 'Verified on reconsideration',
      })
      .expect(200);
    expect(approved.body.level).toBe('VERIFIED');

    // Audit log recorded
    const audit = await api.prisma.auditLog.findFirst({
      where: { action: 'verification.reopen', entityId: checkId },
    });
    expect(audit).not.toBeNull();
    expect(worker.workerId).toBeTruthy();
  });

  it('refuses reopening terminal rejections (SUSPECTED_TAMPERING / CRIMINAL_RECORD_DISQUALIFIED)', async () => {
    const { checkId } = await submitAndReject('SUSPECTED_TAMPERING', 'Tampered document');
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, {
        reason: 'Trying to reopen terminal rejection',
      })
      .expect(422);
  });
});
