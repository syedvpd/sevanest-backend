import '../support/env-api-integration';
import {
  ApiApp,
  createApiApp,
  loginAdmin,
  loginAdminWithPermissions,
  loginWithOtp,
  unique,
} from '../support/api-app';
import { as, categoryId, createArea, onboardWorker, setRequiredChecks } from '../support/workforce';
import { makeBooking } from '../support/bookings';
import { SAMPLE_PNG } from '../support/images';

describe('Worker iOS App Bugs 001-031 (integration)', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;
  let area: { id: string };
  let driverCatId: string;
  let babysitterCatId: string;
  let cookCatId: string;

  beforeAll(async () => {
    api = await createApiApp();
    admin = await loginAdmin(api);
    await setRequiredChecks(api, admin, ['IDENTITY']);
    area = await createArea(api, admin, { name: `IosArea-${unique()}`, city: 'Hyderabad' });

    driverCatId = await categoryId(api, 'DRIVER');
    babysitterCatId = await categoryId(api, 'BABYSITTER');
    cookCatId = await categoryId(api, 'COOK');
  });

  afterAll(async () => {
    await api.close();
  });

  it('BUG-006/007/008/009/017/019/023/024/031: unified worker preferences, per-service experience, multi-arrangements, role timings, email & address validation', async () => {
    const session = await loginWithOtp(api, { appType: 'WORKER' });
    await as(api, session).post('/api/v1/workers/me', { name: 'Kiran Rao' }).expect(201);

    // BUG-006: reject invalid city/area/pincode
    await as(api, session)
      .patch('/api/v1/workers/me', {
        address: { line: '12 Main', area: '12345', city: '999', pincode: '000001' },
      })
      .expect(400);

    // Valid address + emergency contact
    await as(api, session)
      .patch('/api/v1/workers/me', {
        address: { line: '12 Main', area: 'Sector 14', city: 'Hyderabad', pincode: '500081' },
        emergencyContact: { name: 'Lakshmi Rao', mobile: '9876543210' },
      })
      .expect(200);

    // BUG-007: set multiple categories + per-service experience
    const catRes = await as(api, session)
      .put('/api/v1/workers/me/categories', {
        skills: [
          { categoryId: driverCatId, experienceMonths: 60 },
          { categoryId: babysitterCatId, experienceMonths: 24 },
        ],
      })
      .expect(200);

    expect(catRes.body.categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: driverCatId, code: 'DRIVER', experienceMonths: 60 }),
        expect.objectContaining({ id: babysitterCatId, code: 'BABYSITTER', experienceMonths: 24 }),
      ]),
    );
    expect(catRes.body.missingForSubmission).not.toContain('experience');

    // Reject unselected category experience
    await as(api, session)
      .patch('/api/v1/workers/me', {
        skillExperiences: [{ categoryId: cookCatId, experienceMonths: 12 }],
      })
      .expect(400);

    // BUG-008 & BUG-009: multiple/all 4 work arrangements with arrangement-specific pay & LIVE_IN without shift/days
    const availRes = await as(api, session)
      .patch('/api/v1/workers/me/availability', {
        areaIds: [area.id],
        engagementPreferences: ['FULL_TIME', 'PART_TIME', 'HOURLY', 'LIVE_IN'],
        arrangements: [
          {
            engagementPreference: 'FULL_TIME',
            expectedSalary: 25000,
            availableDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
            shiftPreference: 'MORNING',
          },
          {
            engagementPreference: 'HOURLY',
            expectedSalary: 300,
            timeWindows: [{ start: '09:00', end: '13:00' }],
          },
          {
            engagementPreference: 'LIVE_IN',
            expectedSalary: 30000,
          },
        ],
        roleAvailabilities: [
          { categoryId: driverCatId, timeWindows: [{ start: '07:00', end: '11:00' }] },
          { categoryId: babysitterCatId, timeWindows: [{ start: '14:00', end: '18:00' }] },
        ],
      })
      .expect(200);

    expect(availRes.body.engagementPreferences).toEqual(
      expect.arrayContaining(['FULL_TIME', 'PART_TIME', 'HOURLY', 'LIVE_IN']),
    );
    expect(availRes.body.areas.map((a: { id: string }) => a.id)).toEqual([area.id]);
    expect(availRes.body.roleAvailabilities).toHaveLength(2);

    // BUG-031: updating one role does not overwrite another; unselected role rejected
    await as(api, session)
      .patch('/api/v1/workers/me/availability', {
        roleAvailabilities: [
          { categoryId: cookCatId, timeWindows: [{ start: '09:00', end: '12:00' }] },
        ],
      })
      .expect(400);

    const roleUpdate = await as(api, session)
      .patch('/api/v1/workers/me/availability', {
        roleAvailabilities: [
          { categoryId: driverCatId, timeWindows: [{ start: '08:00', end: '12:00' }] },
        ],
      })
      .expect(200);
    expect(roleUpdate.body.roleAvailabilities).toHaveLength(2);
    expect(roleUpdate.body.areas.map((a: { id: string }) => a.id)).toEqual([area.id]);

    // BUG-017 & BUG-023 & BUG-024: languages + salary partial update & profile personal fields
    await as(api, session)
      .patch('/api/v1/workers/me', { languages: ['en', 'hi', 'te'] })
      .expect(200);
    await as(api, session).patch('/api/v1/workers/me', { expectedSalary: 24000 }).expect(200);
    await api.prisma.user.update({
      where: { id: session.userId },
      data: { email: `kiran.${unique()}@example.com` },
    });

    const me = await as(api, session).get('/api/v1/workers/me').expect(200);
    expect(me.body.languages).toEqual(['en', 'hi', 'te']);
    expect(me.body.expectedSalary).toBe(24000);
    expect(me.body.mobile).toBe(session.mobile);
    expect(me.body.email).toContain('kiran.');

    // Verify arrangement-specific salary from BUG-009 was not overwritten by global expectedSalary update
    const availAfter = await as(api, session).get('/api/v1/workers/me/availability').expect(200);
    const ft = (
      availAfter.body.arrangements as Array<{
        engagementPreference: string;
        expectedSalary: number | null;
      }>
    ).find((a) => a.engagementPreference === 'FULL_TIME');
    expect(ft?.expectedSalary).toBe(25000);
  });

  it('BUG-010: Driver requires LICENSE while Babysitter does not, and Driver+Babysitter supports both documents independently', async () => {
    const driver = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['DRIVER'] });
    const driverVerif = await as(api, driver).get('/api/v1/workers/me/verification').expect(200);
    expect(driverVerif.body.requiredChecks).toContain('LICENSE');

    const sitter = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['BABYSITTER'] });
    const sitterVerif = await as(api, sitter).get('/api/v1/workers/me/verification').expect(200);
    expect(sitterVerif.body.requiredChecks).not.toContain('LICENSE');

    const both = await onboardWorker(api, {
      areaIds: [area.id],
      categoryCodes: ['DRIVER', 'BABYSITTER'],
    });
    const bothVerif = await as(api, both).get('/api/v1/workers/me/verification').expect(200);
    expect(bothVerif.body.requiredChecks).toContain('LICENSE');
    expect(bothVerif.body.requiredChecks).not.toContain('SKILL_CERTIFICATE');

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const upLic = await as(api, both)
      .post('/api/v1/workers/me/verification/checks/LICENSE/documents', {
        contentType: 'application/pdf',
        sizeBytes: pdfBytes.length,
      })
      .expect(201);
    const upCert = await as(api, both)
      .post('/api/v1/workers/me/verification/checks/SKILL_CERTIFICATE/documents', {
        contentType: 'application/pdf',
        sizeBytes: pdfBytes.length,
      })
      .expect(201);
    expect(upLic.body.documentId).not.toBe(upCert.body.documentId);
  });

  it('BUG-014/015/016/024/028/029: Support categories role filter, booking ownership, contact request, and Safety report mandatory fields & explicit block', async () => {
    const workerZero = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['COOK'] });
    const customer = await loginWithOtp(api, { appType: 'CUSTOMER' });
    const { id: bookingId, worker: workerOther } = await makeBooking(
      api,
      admin,
      customer,
      area.id,
      'MATCHED',
    );

    // BUG-014: worker does not see WORKER_CONDUCT; customer does
    const cat = await api.prisma.supportCategory.upsert({
      where: { code: 'WORKER_CONDUCT' },
      create: { code: 'WORKER_CONDUCT', name: 'Worker conduct', isEnabled: true },
      update: { isEnabled: true },
    });
    const otherCat = await api.prisma.supportCategory.upsert({
      where: { code: 'OTHER' },
      create: { code: 'OTHER', name: 'Other', isEnabled: true },
      update: { isEnabled: true },
    });
    const wCats = await as(api, workerZero).get('/api/v1/support/categories').expect(200);
    expect((wCats.body as Array<{ code: string }>).some((c) => c.code === 'WORKER_CONDUCT')).toBe(
      false,
    );
    const cCats = await as(api, customer).get('/api/v1/support/categories').expect(200);
    expect((cCats.body as Array<{ code: string }>).some((c) => c.code === cat.code)).toBe(true);

    // BUG-015 & BUG-016: workerZero has 0 bookings and cannot reference workerOther's booking
    const wBookings = await as(api, workerZero).get('/api/v1/workers/me/bookings').expect(200);
    expect(wBookings.body.data).toHaveLength(0);
    await as(api, workerZero)
      .post('/api/v1/support/tickets', {
        categoryId: otherCat.id,
        description: 'Attempting to use another worker booking id',
        bookingId,
      })
      .expect(404);
    const createdTicket = await as(api, workerZero)
      .post('/api/v1/support/tickets', {
        categoryId: otherCat.id,
        subject: 'Contact number / email update request',
        description: 'Please update my registered mobile number and email address.',
        bookingId: '',
      })
      .expect(201);
    expect(createdTicket.body.id).toBeTruthy();

    // BUG-028 & BUG-029: worker safety report requires bookingId + note, and does not auto-block
    await as(api, workerOther)
      .post('/api/v1/safety/reports', {
        bookingId,
        reasonCode: 'HARASSMENT',
        note: '   ',
      })
      .expect(400);

    await as(api, workerOther)
      .post('/api/v1/safety/reports', {
        bookingId,
        reasonCode: 'HARASSMENT',
        note: 'Customer used abusive language',
      })
      .expect(201);

    expect(
      await api.prisma.userBlock.count({
        where: { blockerUserId: workerOther.userId, blockedUserId: customer.userId },
      }),
    ).toBe(0);

    await as(api, workerOther)
      .post('/api/v1/safety/reports', {
        bookingId,
        reasonCode: 'SAFETY_CONCERN',
        note: 'Severe safety threat',
        alsoBlock: true,
      })
      .expect(201);

    expect(
      await api.prisma.userBlock.count({
        where: { blockerUserId: workerOther.userId, blockedUserId: customer.userId },
      }),
    ).toBe(1);
  });

  it('Admin Worker Photo: GET /api/v1/admin/workers/:workerId/photo enforces RBAC, 404s, and returns signed links', async () => {
    const worker = await onboardWorker(api, { areaIds: [area.id], categoryCodes: ['COOK'] });
    const verifExec = await loginAdminWithPermissions(api, ['worker.view', 'verification.review']);
    const supportExec = await loginAdminWithPermissions(api, ['support.view']);

    // 404 before photo uploaded
    await as(api, admin).get(`/api/v1/admin/workers/${worker.workerId}/photo`).expect(404);
    await as(api, verifExec)
      .get('/api/v1/admin/workers/00000000-0000-7000-8000-000000000000/photo')
      .expect(404);

    // Upload and confirm photo as worker
    const reqUpload = await as(api, worker)
      .post('/api/v1/workers/me/photo', {
        contentType: 'image/png',
        sizeBytes: SAMPLE_PNG.length,
      })
      .expect(201);
    const originalKey = api.storage.issuedUploads.at(-1)!.objectKey;
    api.storage.simulateUpload(originalKey, SAMPLE_PNG.length, SAMPLE_PNG);
    await as(api, worker)
      .post(`/api/v1/workers/me/photo/${reqUpload.body.photoId}/confirm`)
      .expect(200);

    // 403 for non-admin or admin without worker.view
    await as(api, worker).get(`/api/v1/admin/workers/${worker.workerId}/photo`).expect(403);
    await as(api, supportExec).get(`/api/v1/admin/workers/${worker.workerId}/photo`).expect(403);

    // 200 for Super Admin and Verification Executive
    for (const staff of [admin, verifExec]) {
      const res = await as(api, staff)
        .get(`/api/v1/admin/workers/${worker.workerId}/photo`)
        .expect(200);
      expect(Object.keys(res.body as object).sort()).toEqual([
        'cacheKey',
        'expiresAt',
        'largeUrl',
        'url',
      ]);
      expect(typeof res.body.url).toBe('string');
      expect(typeof res.body.largeUrl).toBe('string');
      expect(res.body.cacheKey).toBe(reqUpload.body.photoId);
    }
  });
});
