import '../support/env-api-integration';
import { ApiApp, createApiApp, loginAdmin, loginAdminWithPermissions } from '../support/api-app';
import { as, createArea, onboardWorker, setRequiredChecks } from '../support/workforce';
import { SAMPLE_PNG } from '../support/images';

interface HistoryItem {
  id: string;
  workerId: string | null;
  workerName: string | null;
  applicationReference: string | null;
  checkId: string | null;
  checkType: string | null;
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  remarks: string | null;
  timestamp: string;
}

describe('Verification History (integration)', () => {
  let api: ApiApp;
  let superAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let area: { id: string };

  beforeAll(async () => {
    api = await createApiApp();
    superAdmin = await loginAdmin(api);
    await setRequiredChecks(api, superAdmin, ['IDENTITY']);
    area = await createArea(api, superAdmin, {
      name: `HistoryArea-${Date.now()}`,
      city: 'Hyderabad',
    });
  });

  afterAll(async () => {
    await api.close();
  });

  it('enforces RBAC, records every verification action separately in descending order, and supports filters/pagination', async () => {
    const verifier = await loginAdminWithPermissions(api, [
      'worker.view',
      'verification.review',
      'verification.document.view',
      'verification.decide',
      'verification.signoff',
    ]);
    await api.prisma.adminProfile.upsert({
      where: { userId: verifier.userId },
      create: { userId: verifier.userId, fullName: 'Executive 1' },
      update: { fullName: 'Executive 1' },
    });
    const ops = await loginAdminWithPermissions(api, ['worker.view', 'worker.activate']);
    const support = await loginAdminWithPermissions(api, ['support.view', 'support.manage']);

    // Unauthorized roles get 403; unauthenticated gets 401
    await as(api, ops).get('/api/v1/admin/verification/history').expect(403);
    await as(api, support).get('/api/v1/admin/verification/history').expect(403);
    await api.http().get('/api/v1/admin/verification/history').expect(401);

    // Onboard worker and run full verification lifecycle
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

    const dossier = await as(api, verifier)
      .get(`/api/v1/admin/workers/${worker.workerId}/verification`)
      .expect(200);
    const checkId = (dossier.body.checks as Array<{ checkType: string; checkId: string }>).find(
      (c) => c.checkType === 'IDENTITY',
    )!.checkId;
    const appRef = dossier.body.applicationReference as string;

    // Start review, view document, reject with remarks
    await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/start-review`, {})
      .expect(200);
    await as(api, verifier)
      .get(`/api/v1/admin/verification/documents/${req.body.documentId}/link`)
      .expect(200);
    await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/reject`, {
        reasonCode: 'BLURRY_IMAGE',
        remarks: 'Photo is blurry',
      })
      .expect(200);

    // Super Admin reopens with remarks
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${checkId}/reopen`, {
        reason: 'Reopen for second look',
      })
      .expect(200);

    // Verifier claims again and approves
    await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/start-review`, {})
      .expect(200);
    await as(api, verifier)
      .post(`/api/v1/admin/verification/checks/${checkId}/approve`, {
        remarks: 'Verified on second review',
      })
      .expect(200);

    // Sign off, complete criminal declaration, and activate
    await as(api, verifier)
      .post(`/api/v1/admin/workers/${worker.workerId}/verification/sign-off`, {})
      .expect(200);
    await as(api, worker)
      .put('/api/v1/workers/me/criminal-declaration', {
        hasCriminalRecord: false,
        accepted: true,
      })
      .expect(200);
    await as(api, superAdmin)
      .post(`/api/v1/admin/workers/${worker.workerId}/activate`, {})
      .expect(200);

    // Query by workerId as VERIFICATION_EXECUTIVE
    const byWorker = await as(api, verifier)
      .get(`/api/v1/admin/verification/history?search=${worker.workerId}&limit=50`)
      .expect(200);

    const rows = byWorker.body.data as HistoryItem[];
    expect(byWorker.body.meta.page).toBe(1);
    expect(byWorker.body.meta.limit).toBe(50);
    expect(byWorker.body.meta.total).toBe(rows.length);
    expect(byWorker.body.meta.totalPages).toBe(1);

    // Verify all lifecycle actions are present as separate rows (not grouped)
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'verification.document_request',
        'verification.document_confirm',
        'verification.check_submit',
        'verification.start_review',
        'verification.document_view',
        'verification.reject',
        'verification.reopen',
        'verification.approve',
        'verification.worker_signoff',
        'worker.activate',
      ]),
    );
    expect(actions).not.toContain('verification.requirements_set');

    // Descending timestamp order
    for (let i = 1; i < rows.length; i++) {
      expect(new Date(rows[i - 1].timestamp).getTime()).toBeGreaterThanOrEqual(
        new Date(rows[i].timestamp).getTime(),
      );
    }

    // Verify exact fields on reject, reopen, approve
    const rejectRow = rows.find((r) => r.action === 'verification.reject')!;
    expect(rejectRow).toMatchObject({
      workerId: worker.workerId,
      applicationReference: appRef,
      checkId,
      checkType: 'IDENTITY',
      actorId: verifier.userId,
      previousStatus: 'IN_REVIEW',
      newStatus: 'REJECTED',
      remarks: 'Photo is blurry',
    });
    expect(rejectRow.actorRole).toBeTruthy();
    expect(rejectRow.workerName).toBeTruthy();
    expect(rejectRow.actorName).toBe('Executive 1');

    const reopenRow = rows.find((r) => r.action === 'verification.reopen')!;
    expect(reopenRow).toMatchObject({
      previousStatus: 'REJECTED',
      newStatus: 'SUBMITTED',
      remarks: 'Reopen for second look',
      actorId: superAdmin.userId,
      actorRole: 'SUPER_ADMIN',
    });

    const approveRow = rows.find((r) => r.action === 'verification.approve')!;
    expect(approveRow).toMatchObject({
      previousStatus: 'IN_REVIEW',
      newStatus: 'APPROVED',
      remarks: 'Verified on second review',
    });

    // Search by applicationReference + status=APPROVED
    const approvedOnly = await as(api, superAdmin)
      .get(`/api/v1/admin/verification/history?search=${appRef}&status=APPROVED`)
      .expect(200);
    expect((approvedOnly.body.data as HistoryItem[]).length).toBe(1);
    expect(approvedOnly.body.data[0].action).toBe('verification.approve');

    // Pagination check (limit=2)
    const paged = await as(api, verifier)
      .get(`/api/v1/admin/verification/history?search=${appRef}&page=2&limit=2`)
      .expect(200);
    expect(paged.body.data).toHaveLength(2);
    expect(paged.body.meta.page).toBe(2);
    expect(paged.body.meta.limit).toBe(2);
    expect(paged.body.meta.totalPages).toBe(Math.ceil(paged.body.meta.total / 2));

    // Invalid date range rejected with 400
    await as(api, verifier)
      .get('/api/v1/admin/verification/history?from=2026-12-10&to=2026-12-01')
      .expect(400);
  });
});
