import '../support/env-api-integration';
import {
  ApiApp,
  createApiApp,
  loginAdmin,
  loginAdminWithPermissions,
  loginWithOtp,
} from '../support/api-app';
import { makeBooking } from '../support/bookings';
import { as, categoryId, createArea, setRequiredChecks } from '../support/workforce';

const today = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

describe('Admin performance optimizations & global attendance (integration)', () => {
  let api: ApiApp;
  let admin: Awaited<ReturnType<typeof loginAdmin>>;

  beforeAll(async () => {
    api = await createApiApp();
    admin = await loginAdmin(api);
  });

  afterAll(async () => {
    await api.close();
  });

  it('GET /admin/customers includes locality, city, and fullAddress without extra detail calls', async () => {
    const customer = await loginWithOtp(api, { appType: 'CUSTOMER' });
    await as(api, customer)
      .post('/api/v1/customers/me', {
        name: 'List Address Customer',
        email: 'list-addr@example.test',
        preferredLanguage: 'en',
      })
      .expect(201);
    await as(api, customer)
      .post('/api/v1/customers/me/addresses', {
        line: '42 Jubilee Rd',
        area: 'Jubilee Hills',
        city: 'Hyderabad',
        pincode: '500033',
        isDefault: true,
      })
      .expect(201);

    const res = await as(api, admin)
      .get('/api/v1/admin/customers?name=List%20Address%20Customer&limit=20')
      .expect(200);
    const row = res.body.data.find((r: { userId: string }) => r.userId === customer.userId);
    expect(row).toBeDefined();
    expect(row.locality).toBe('Jubilee Hills');
    expect(row.city).toBe('Hyderabad');
    expect(row.fullAddress).toContain('42 Jubilee Rd');
    expect(row.fullAddress).toContain('Jubilee Hills');
  });

  it('GET /admin/workers includes experienceMonths/experienceYears and filters applicationStatus in SQL', async () => {
    const worker = await loginWithOtp(api, { appType: 'WORKER' });
    const area = await createArea(api, admin);
    const catId = await categoryId(api, 'HOUSE_MAID');
    await as(api, worker)
      .post('/api/v1/workers/me', {
        name: 'Experienced Worker',
        gender: 'FEMALE',
        dateOfBirth: '1993-05-10',
        address: {
          line: '10 Main St',
          area: area.name,
          city: area.city,
          pincode: '500081',
        },
        categoryIds: [catId],
      })
      .expect(201);
    await as(api, worker).patch('/api/v1/workers/me', { experienceMonths: 38 }).expect(200);

    const draftRes = await as(api, admin)
      .get('/api/v1/admin/workers?applicationStatus=DRAFT&name=Experienced%20Worker')
      .expect(200);
    const found = draftRes.body.data.find((w: { userId: string }) => w.userId === worker.userId);
    expect(found).toBeDefined();
    expect(found.applicationStatus).toBe('DRAFT');
    expect(found.experienceMonths).toBe(38);
    expect(found.experienceYears).toBe(3);

    const activeRes = await as(api, admin)
      .get('/api/v1/admin/workers?applicationStatus=ACTIVE&name=Experienced%20Worker')
      .expect(200);
    expect(
      activeRes.body.data.find((w: { userId: string }) => w.userId === worker.userId),
    ).toBeUndefined();
  });

  it('GET /admin/service-areas includes activeWorkersCount matching verifiedActiveWorkerCount', async () => {
    const area = await createArea(api, admin);
    const single = await as(api, admin).get(`/api/v1/admin/service-areas/${area.id}`).expect(200);
    expect(typeof single.body.activeWorkersCount).toBe('number');
    expect(single.body.activeWorkersCount).toBe(single.body.verifiedActiveWorkerCount);

    const res = await as(api, admin)
      .get(`/api/v1/admin/service-areas?city=${encodeURIComponent(area.city)}&limit=100`)
      .expect(200);
    const found = res.body.data.find((a: { id: string }) => a.id === area.id);
    expect(found).toBeDefined();
    expect(typeof found.activeWorkersCount).toBe('number');
    expect(found.activeWorkersCount).toBe(found.verifiedActiveWorkerCount);
  });

  it('GET /admin/attendance supports global date-range, worker, booking, and status filters with RBAC', async () => {
    await setRequiredChecks(api, admin, ['IDENTITY']);
    const area = await createArea(api, admin);
    const customer = await loginWithOtp(api, { appType: 'CUSTOMER' });
    const booking = await makeBooking(api, admin, customer, area.id, 'ACTIVE');
    const date = today();
    await api.prisma
      .$executeRaw`UPDATE bookings SET start_date = ${date}::date WHERE id = ${booking.id}::uuid`;

    await as(api, admin)
      .post(`/api/v1/admin/attendance/bookings/${booking.id}`, { date, status: 'PRESENT' })
      .expect(201);

    const noPerm = await loginAdminWithPermissions(api, ['customer.view']);
    await as(api, noPerm).get('/api/v1/admin/attendance').expect(403);

    await as(api, admin).get('/api/v1/admin/attendance?from=2026-12-10&to=2026-12-01').expect(400);

    const list = await as(api, admin)
      .get(
        `/api/v1/admin/attendance?from=${date}&to=${date}&bookingId=${booking.id}&status=PRESENT`,
      )
      .expect(200);
    expect(list.body.data.length).toBe(1);
    expect(list.body.data[0].bookingId).toBe(booking.id);
    expect(list.body.data[0].workerId).toBe(booking.worker.workerId);
    expect(list.body.data[0].bookingStatus).toBe('ACTIVE');
    expect(list.body.data[0].workerName).toBeTruthy();
  });

  it('auto-activates due CONFIRMED booking on worker check-in while rejecting future CONFIRMED bookings', async () => {
    await setRequiredChecks(api, admin, ['IDENTITY']);
    const area = await createArea(api, admin);
    const customer = await loginWithOtp(api, { appType: 'CUSTOMER' });
    const dueBooking = await makeBooking(api, admin, customer, area.id, 'CONFIRMED');
    const date = today();
    await api.prisma
      .$executeRaw`UPDATE bookings SET start_date = ${date}::date, from_minute = 0 WHERE id = ${dueBooking.id}::uuid`;

    const checkIn = await as(api, dueBooking.worker)
      .post(`/api/v1/workers/me/attendance/bookings/${dueBooking.id}/check-in`)
      .expect(201);
    expect(checkIn.body.status).toBe('PRESENT');
    expect(checkIn.body.checkInAt).toBeTruthy();

    const updated = await api.prisma.booking.findUnique({ where: { id: dueBooking.id } });
    expect(updated?.status).toBe('ACTIVE');

    // Future CONFIRMED booking (makeBooking defaults to tomorrow) must still return 409 BOOKING_NOT_ACTIVE
    const futureBooking = await makeBooking(api, admin, customer, area.id, 'CONFIRMED');
    const rejected = await as(api, futureBooking.worker)
      .post(`/api/v1/workers/me/attendance/bookings/${futureBooking.id}/check-in`)
      .expect(409);
    expect(rejected.body.code).toBe('BOOKING_NOT_ACTIVE');
  });
});
