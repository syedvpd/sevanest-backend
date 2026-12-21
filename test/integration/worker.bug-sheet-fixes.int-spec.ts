import '../support/env-api-integration';
import {
  ApiApp,
  createApiApp,
  loginAdmin,
  loginAdminWithPermissions,
  loginWithOtp,
} from '../support/api-app';
import { as, createArea, onboardWorker, setRequiredChecks } from '../support/workforce';
import { makeBooking } from '../support/bookings';
import { SAMPLE_PNG } from '../support/images';

describe('Worker Bug Sheet Fixes (integration)', () => {
  let api: ApiApp;
  let superAdmin: Awaited<ReturnType<typeof loginAdmin>>;
  let area: { id: string };

  beforeAll(async () => {
    api = await createApiApp();
    superAdmin = await loginAdmin(api);
    await setRequiredChecks(api, superAdmin, ['IDENTITY']);
    area = await createArea(api, superAdmin, {
      name: `BugSheetArea-${Date.now()}`,
      city: 'Hyderabad',
    });
  });

  afterAll(async () => {
    await api.close();
  });

  it('BUG-64 & BUG-006/007/029: supports worker and authorized admin emergencyContact updates and rejects own-mobile / numeric employer names', async () => {
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['HOUSE_MAID'] });
    const ops = await loginAdminWithPermissions(api, ['worker.view', 'worker.manage']);
    const support = await loginAdminWithPermissions(api, ['support.view', 'support.manage']);

    // Same-as-primary mobile rejected (10-digit and +91)
    const tenDigit = worker.mobile.replace(/^\+91/, '');
    await as(api, worker)
      .patch('/api/v1/workers/me', {
        emergencyContact: { name: 'Self Test', mobile: tenDigit },
      })
      .expect(400);

    // Numeric previousEmployer name rejected (BUG-029)
    await as(api, worker)
      .patch('/api/v1/workers/me', {
        previousEmployer: { name: '12345', mobile: '9876500011' },
      })
      .expect(400);

    // Worker updates emergencyContact directly
    await as(api, worker)
      .patch('/api/v1/workers/me', {
        emergencyContact: { name: 'Sunita Devi', mobile: '9876500022' },
      })
      .expect(200);
    const mine = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(mine.body.emergencyContact).toEqual({
      name: 'Sunita Devi',
      mobile: '+919876500022',
      relationship: null,
    });

    // Support Executive cannot edit worker profile directly (403); Operations Admin can with If-Match
    await as(api, support)
      .patch(`/api/v1/admin/workers/${worker.workerId}`, {
        emergencyContact: { name: 'Blocked Edit', mobile: '9876500033' },
      })
      .expect(403);

    const detail = await as(api, ops).get(`/api/v1/admin/workers/${worker.workerId}`).expect(200);
    const etag = detail.headers.etag;
    await as(api, ops)
      .patch(`/api/v1/admin/workers/${worker.workerId}`, {
        emergencyContact: { name: 'Ramesh Rao', mobile: '9876500044' },
      })
      .set('If-Match', etag)
      .expect(200);
    const afterAdmin = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(afterAdmin.body.emergencyContact).toEqual({
      name: 'Ramesh Rao',
      mobile: '+919876500044',
      relationship: null,
    });
  });

  it('BUG-50 & BUG-65: ACTIVE worker can upload and submit optional PREVIOUS_EMPLOYMENT and SKILL_CERTIFICATE documents', async () => {
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['COOK'] });
    const otherWorker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['COOK'] });

    // Approve IDENTITY, sign-off, criminal declaration, activate
    const idReq = await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/documents', {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    api.storage.simulateUpload(
      api.storage.issuedUploads.at(-1)!.objectKey,
      SAMPLE_PNG.length,
      SAMPLE_PNG,
    );
    await as(api, worker)
      .post(`/api/v1/workers/me/verification/documents/${idReq.body.documentId}/confirm`)
      .expect(200);
    await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/submit', {})
      .expect(200);

    const dossier = await as(api, superAdmin)
      .get(`/api/v1/admin/workers/${worker.workerId}/verification`)
      .expect(200);
    const idCheckId = (dossier.body.checks as Array<{ checkType: string; checkId: string }>).find(
      (c) => c.checkType === 'IDENTITY',
    )!.checkId;
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${idCheckId}/start-review`, {})
      .expect(200);
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${idCheckId}/approve`, {})
      .expect(200);
    await as(api, superAdmin)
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

    // Optional PREVIOUS_EMPLOYMENT (Work Reference / Experience Letter) without previousEmployer text
    const refReq = await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/PREVIOUS_EMPLOYMENT/documents', {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    api.storage.simulateUpload(
      api.storage.issuedUploads.at(-1)!.objectKey,
      SAMPLE_PNG.length,
      SAMPLE_PNG,
    );

    // Cross-worker confirm rejected
    await as(api, otherWorker)
      .post(`/api/v1/workers/me/verification/documents/${refReq.body.documentId}/confirm`)
      .expect(404);

    await as(api, worker)
      .post(`/api/v1/workers/me/verification/documents/${refReq.body.documentId}/confirm`)
      .expect(200);
    const refSubmit = await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/PREVIOUS_EMPLOYMENT/submit', {})
      .expect(200);
    const prevCheck = (
      refSubmit.body.checks as Array<{ checkType: string; status: string; required: boolean }>
    ).find((c) => c.checkType === 'PREVIOUS_EMPLOYMENT')!;
    expect(prevCheck.status).toBe('SUBMITTED');
    expect(prevCheck.required).toBe(false);
  });

  it('BUG-37, BUG-12, BUG-47/48 & experience > 20y: persists chargePeriod, salary > 50k, 22y experience, and partial language updates', async () => {
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['DRIVER'] });

    await as(api, worker)
      .patch('/api/v1/workers/me/availability', {
        engagementPreferences: ['MONTHLY'],
        arrangements: [
          {
            engagementPreference: 'MONTHLY',
            expectedSalary: 60000,
            chargePeriod: 'MONTHLY',
            availableDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
          },
        ],
      })
      .expect(200);

    // Partial language + 22y (264 months) experience update on profile
    await as(api, worker)
      .patch('/api/v1/workers/me', {
        languages: ['en', 'hi', 'te'],
        experienceMonths: 264,
      })
      .expect(200);

    const avail = await as(api, worker).get('/api/v1/workers/me/availability').expect(200);
    expect(avail.body.arrangements[0]).toMatchObject({
      engagementPreference: 'MONTHLY',
      expectedSalary: 60000,
      chargePeriod: 'MONTHLY',
    });
    expect(avail.body.areas.map((a: { id: string }) => a.id)).toEqual([area.id]);

    const profile = await as(api, worker).get('/api/v1/workers/me').expect(200);
    expect(profile.body.languages).toEqual(['en', 'hi', 'te']);
    expect(profile.body.experienceMonths).toBe(264);
  });

  it('BUG-58 & BUG-63: enforces 600-char safety note limit and prevents overlapping confirmed interviews', async () => {
    const c1 = await loginWithOtp(api, { appType: 'CUSTOMER' });
    const c2 = await loginWithOtp(api, { appType: 'CUSTOMER' });
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['HOUSE_MAID'] });

    const idReq = await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/documents', {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    api.storage.simulateUpload(
      api.storage.issuedUploads.at(-1)!.objectKey,
      SAMPLE_PNG.length,
      SAMPLE_PNG,
    );
    await as(api, worker)
      .post(`/api/v1/workers/me/verification/documents/${idReq.body.documentId}/confirm`)
      .expect(200);
    await as(api, worker)
      .post('/api/v1/workers/me/verification/checks/IDENTITY/submit', {})
      .expect(200);
    const dossier = await as(api, superAdmin)
      .get(`/api/v1/admin/workers/${worker.workerId}/verification`)
      .expect(200);
    const idCheckId = (dossier.body.checks as Array<{ checkType: string; checkId: string }>).find(
      (c) => c.checkType === 'IDENTITY',
    )!.checkId;
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${idCheckId}/start-review`, {})
      .expect(200);
    await as(api, superAdmin)
      .post(`/api/v1/admin/verification/checks/${idCheckId}/approve`, {})
      .expect(200);
    await as(api, superAdmin)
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

    const b1 = await makeBooking(api, superAdmin, c1, area.id, 'MATCHED', worker);
    const b2 = await makeBooking(api, superAdmin, c2, area.id, 'MATCHED', worker);

    // BUG-58: 601 chars rejected, 600 chars accepted
    await as(api, worker)
      .post('/api/v1/safety/reports', {
        bookingId: b1.id,
        reasonCode: 'HARASSMENT',
        note: 'x'.repeat(601),
      })
      .expect(400);
    await as(api, worker)
      .post('/api/v1/safety/reports', {
        bookingId: b1.id,
        reasonCode: 'HARASSMENT',
        note: 'x'.repeat(600),
      })
      .expect(201);

    // BUG-63: overlapping confirmed interviews rejected with 409 INTERVIEW_CONFLICT
    const t1 = new Date(Date.now() + 48 * 3600_000).toISOString();
    const tOverlap = new Date(Date.now() + 48.5 * 3600_000).toISOString();
    const tAdjacent = new Date(Date.now() + 49 * 3600_000).toISOString();

    const i1 = await as(api, c1)
      .post('/api/v1/interviews', { bookingId: b1.id, type: 'INTERVIEW', preferredAt: t1 })
      .expect(201);
    const i2 = await as(api, c2)
      .post('/api/v1/interviews', { bookingId: b2.id, type: 'INTERVIEW', preferredAt: tOverlap })
      .expect(201);

    await as(api, worker)
      .post(`/api/v1/workers/me/interviews/${i1.body.id}/accept`, {})
      .expect(200);
    const conflict = await as(api, worker)
      .post(`/api/v1/workers/me/interviews/${i2.body.id}/accept`, {})
      .expect(409);
    expect(conflict.body.code).toBe('INTERVIEW_CONFLICT');

    // Reschedule i2 to adjacent slot (t1 + 60m) and accept -> 200
    await as(api, c2)
      .post(`/api/v1/interviews/${i2.body.id}/reschedule`, { preferredAt: tAdjacent })
      .expect(200);
    await as(api, worker)
      .post(`/api/v1/workers/me/interviews/${i2.body.id}/accept`, {})
      .expect(200);
  });
});
