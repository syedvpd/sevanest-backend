import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { BookingService } from './booking.service';
import { InterviewErrorCode, InterviewService, toInterviewView } from './interview.service';

describe('Customer interview & booking fixes (IT-028, IT-029, SLOT_TAKEN)', () => {
  const baseBooking = {
    id: 'booking-1',
    customerUserId: 'customer-user-1',
    categoryId: 'cat-1',
    areaId: 'area-1',
    engagement: 'PART_TIME' as const,
    fromMinute: 540,
    toMinute: 780,
    status: 'MATCHED' as const,
    workerId: 'worker-1',
    addressId: null,
    scheduleType: null,
    scheduledAt: null,
    startDate: null,
    requestedStartDate: null,
    budgetMinMinor: null,
    budgetMaxMinor: null,
    budgetPeriod: null,
    requirementNote: null,
    outcomeNote: null,
    workerRespondedAt: null,
    respondBy: null,
    proposedSlotAt: null,
    proposedSlotNote: null,
    replacesBookingId: null,
    cancelledByUserId: null,
    idempotencyKey: null,
    requestHash: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  describe('IT-028: forInterview skips requirement-hours window check on POST /bookings', () => {
    function makeBookingService() {
      const mockRepo = {
        findByIdempotencyKey: jest.fn(() => Promise.resolve(null)),
        transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
        create: jest.fn(() => Promise.resolve({ ...baseBooking })),
        lock: jest.fn(() => Promise.resolve({ ...baseBooking })),
        update: jest.fn(() => Promise.resolve({ ...baseBooking })),
        addEvent: jest.fn(() => Promise.resolve(undefined)),
        hasLiveBookingWith: jest.fn(() => Promise.resolve(false)),
        isWorkerBusy: jest.fn(() => Promise.resolve(false)),
        findById: jest.fn(() => Promise.resolve({ ...baseBooking })),
        findManyByIds: jest.fn(() => Promise.resolve([{ ...baseBooking }])),
        list: jest.fn(() => Promise.resolve({ items: [{ ...baseBooking }], total: 1 })),
        listEvents: jest.fn(() => Promise.resolve([])),
      };
      const mockCategories = {
        requireEnabledByCode: jest.fn(() =>
          Promise.resolve({ id: 'cat-1', code: 'DRIVER', name: 'Driver', isEnabled: true }),
        ),
        assertEngagementOffered: jest.fn(() => Promise.resolve(undefined)),
        findByIds: jest.fn(() =>
          Promise.resolve([{ id: 'cat-1', code: 'DRIVER', name: 'Driver', isEnabled: true }]),
        ),
      };
      const mockAreas = {
        requireEnabled: jest.fn(() =>
          Promise.resolve({ id: 'area-1', name: 'Madhapur', city: 'Hyderabad', isEnabled: true }),
        ),
        findByIds: jest.fn(() =>
          Promise.resolve([{ id: 'area-1', name: 'Madhapur', city: 'Hyderabad', isEnabled: true }]),
        ),
      };
      const mockWorkers = {
        requireRefById: jest.fn(() => Promise.resolve({ id: 'worker-1', userId: 'worker-user-1' })),
        displaySummaries: jest.fn(() => Promise.resolve(new Map())),
        contactsByIds: jest.fn(() => Promise.resolve(new Map())),
        namesByIds: jest.fn(() => Promise.resolve(new Map([['worker-1', 'Test Worker']]))),
      };
      const mockSearch = {
        isEligible: jest.fn(() => Promise.resolve(true)),
        photoLinks: jest.fn(() => Promise.resolve(new Map())),
        verifiedIds: jest.fn(() => Promise.resolve(new Set<string>())),
      };
      const mockAudit = { record: jest.fn(() => Promise.resolve(undefined)) };
      const mockOutbox = { notify: jest.fn(() => Promise.resolve(undefined)) };
      const mockHooks = {
        ratedBookingIds: jest.fn(() => Promise.resolve(new Set<string>())),
        paidPaymentIds: jest.fn(() => Promise.resolve(new Map([['booking-1', 'payment-1']]))),
      };
      const mockCustomers = {
        findActiveAddressForBooking: jest.fn(() => Promise.resolve(null)),
      };
      const mockLegal = { assertAccepted: jest.fn(() => Promise.resolve(undefined)) };
      const mockAlerts = {
        record: jest.fn(() => Promise.resolve(undefined)),
        autoResolve: jest.fn(() => Promise.resolve(undefined)),
        raise: jest.fn(() => Promise.resolve(undefined)),
      };
      const mockConfig = {
        travelBufferMinutes: 30,
        ratingAllowEndedEarly: false,
        ops: { workerResponseHours: 24 },
      };
      const mockInterviews = {
        findOpen: jest.fn(() => Promise.resolve({ id: 'interview-1' })),
        cancelOpen: jest.fn(() => Promise.resolve(undefined)),
      };

      const service = new BookingService(
        mockRepo as never,
        mockCategories as never,
        mockAreas as never,
        mockWorkers as never,
        mockSearch as never,
        mockAudit as never,
        mockOutbox as never,
        mockHooks as never,
        mockCustomers as never,
        mockLegal as never,
        mockAlerts as never,
        mockConfig as never,
        mockInterviews as never,
      );

      return { service, mockRepo, mockSearch, mockInterviews, mockOutbox };
    }

    it('omits window and skips isWorkerBusy when forInterview=true', async () => {
      const { service, mockRepo, mockSearch } = makeBookingService();
      await service.create('customer-user-1', {
        category: 'DRIVER',
        areaId: 'area-1',
        engagement: 'PART_TIME',
        availableFrom: '09:00',
        availableTo: '13:00',
        workerId: 'worker-1',
        forInterview: true,
      });

      expect(mockSearch.isEligible).toHaveBeenCalledWith(
        expect.not.objectContaining({ window: expect.anything() }),
      );
      expect(mockRepo.isWorkerBusy).not.toHaveBeenCalled();
    });

    it('still checks window and isWorkerBusy when forInterview is not set', async () => {
      const { service, mockRepo, mockSearch } = makeBookingService();
      await service.create('customer-user-1', {
        category: 'DRIVER',
        areaId: 'area-1',
        engagement: 'PART_TIME',
        availableFrom: '09:00',
        availableTo: '13:00',
        workerId: 'worker-1',
      });

      expect(mockSearch.isEligible).toHaveBeenCalledWith(
        expect.objectContaining({ window: { fromMinute: 540, toMinute: 780 } }),
      );
      expect(mockRepo.isWorkerBusy).toHaveBeenCalled();
    });

    it('IT-029: includes openInterviewId on customer booking detail', async () => {
      const { service, mockInterviews } = makeBookingService();
      const detail = await service.getMine('customer-user-1', 'booking-1');
      expect(detail.openInterviewId).toBe('interview-1');

      mockInterviews.findOpen.mockResolvedValueOnce(null as never);
      const withoutOpen = await service.getMine('customer-user-1', 'booking-1');
      expect(withoutOpen.openInterviewId).toBeNull();
    });

    it('includes replace in allowedActions only for ACTIVE bookings with a worker', async () => {
      const { service, mockRepo } = makeBookingService();
      mockRepo.findById.mockResolvedValueOnce({ ...baseBooking, status: 'ACTIVE' as never });
      const active = await service.getMine('customer-user-1', 'booking-1');
      expect(active.allowedActions).toContain('replace');

      mockRepo.findById.mockResolvedValueOnce({ ...baseBooking, status: 'CONFIRMED' as never });
      const confirmed = await service.getMine('customer-user-1', 'booking-1');
      expect(confirmed.allowedActions).not.toContain('replace');
      expect(confirmed.paymentId).toBe('payment-1');
    });

    it('prioritizes ACTIVE > CONFIRMED > newest unfinished booking in activeForCustomer', async () => {
      const { service, mockRepo } = makeBookingService();
      const matched = { ...baseBooking, id: 'b-matched', status: 'MATCHED' as const };
      const confirmed = { ...baseBooking, id: 'b-confirmed', status: 'CONFIRMED' as never };
      const active = { ...baseBooking, id: 'b-active', status: 'ACTIVE' as never };

      mockRepo.list
        .mockResolvedValueOnce({ items: [matched], total: 3 })
        .mockResolvedValueOnce({ items: [active], total: 1 });
      const resActive = await service.activeForCustomer('customer-user-1');
      expect(resActive.booking?.id).toBe('b-active');
      expect(resActive.total).toBe(3);

      mockRepo.list
        .mockResolvedValueOnce({ items: [matched], total: 2 })
        .mockResolvedValueOnce({ items: [], total: 0 })
        .mockResolvedValueOnce({ items: [confirmed], total: 1 });
      const resConfirmed = await service.activeForCustomer('customer-user-1');
      expect(resConfirmed.booking?.id).toBe('b-confirmed');
      expect(resConfirmed.total).toBe(2);
    });

    it('emits distinct WORKER_DECLINED params for timeout vs explicit decline with permitted worker name', async () => {
      const { service, mockRepo, mockOutbox } = makeBookingService();
      const past = new Date(Date.now() - 3600_000);
      mockRepo.lock.mockResolvedValueOnce({
        ...baseBooking,
        id: '725db7aa-0000-4000-8000-000000000000',
        status: 'MATCHED' as const,
        startDate: '2026-11-07' as never,
        workerRespondedAt: null,
        respondBy: past as never,
      });

      const ok = await service.autoReassignNoResponse(
        '725db7aa-0000-4000-8000-000000000000',
        new Date(),
      );
      expect(ok).toBe(true);
      expect(mockOutbox.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'WORKER_DECLINED',
          params: expect.objectContaining({
            bookingReference: '#725DB7',
            startDate: '2026-11-07',
            declineKind: 'TIMEOUT',
          }),
        }),
        expect.anything(),
      );
      const timeoutParams = (
        (mockOutbox.notify.mock.calls as unknown[][])[0][0] as { params: Record<string, string> }
      ).params;
      expect(timeoutParams.workerName).toBeUndefined();

      mockOutbox.notify.mockClear();
      mockRepo.lock.mockResolvedValueOnce({
        ...baseBooking,
        id: '725db7aa-0000-4000-8000-000000000000',
        status: 'INTERVIEW_TRIAL_SCHEDULED' as never,
        startDate: '2026-11-07' as never,
      });
      await service.act(
        '725db7aa-0000-4000-8000-000000000000',
        'decline',
        { reason: 'Personal emergency' },
        { kind: 'WORKER', userId: 'worker-user-1', workerId: 'worker-1' },
      );
      expect(mockOutbox.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'WORKER_DECLINED',
          params: expect.objectContaining({
            bookingReference: '#725DB7',
            startDate: '2026-11-07',
            workerName: 'Test W.',
            declineKind: 'REJECTED',
            reason: 'Worker declined the booking',
          }),
        }),
        expect.anything(),
      );
    });

    it('autoStartConfirmed activates due CONFIRMED bookings and skips future ones', async () => {
      const { service, mockRepo, mockOutbox } = makeBookingService();
      // 2026-12-16 09:00 IST = 2026-12-16T03:30:00Z (540 minutes in IST)
      const now = new Date('2026-12-16T03:30:00.000Z');

      mockRepo.lock.mockResolvedValueOnce({
        ...baseBooking,
        status: 'CONFIRMED' as never,
        startDate: '2026-12-16' as never,
        fromMinute: 480,
      });
      expect(await service.autoStartConfirmed('booking-1', now)).toBe(true);
      expect(mockRepo.update).toHaveBeenCalledWith(
        'booking-1',
        { status: 'ACTIVE' },
        expect.anything(),
      );
      expect(mockOutbox.notify).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'BOOKING_STARTED' }),
        expect.anything(),
      );

      // Same day but start time in the future (600 > 540) -> stays CONFIRMED
      mockOutbox.notify.mockClear();
      mockRepo.lock.mockResolvedValueOnce({
        ...baseBooking,
        status: 'CONFIRMED' as never,
        startDate: '2026-12-16' as never,
        fromMinute: 600,
      });
      expect(await service.autoStartConfirmed('booking-1', now)).toBe(false);
      expect(mockOutbox.notify).not.toHaveBeenCalled();

      // Future date -> stays CONFIRMED
      mockRepo.lock.mockResolvedValueOnce({
        ...baseBooking,
        status: 'CONFIRMED' as never,
        startDate: '2026-12-17' as never,
        fromMinute: 0,
      });
      expect(await service.autoStartConfirmed('booking-1', now)).toBe(false);
    });
  });

  describe('SLOT_TAKEN on InterviewService.request and reschedule', () => {
    const futureIso = new Date(Date.now() + 24 * 60 * 60_000).toISOString();

    function makeInterviewService(slotTaken: boolean) {
      const createdRow = {
        id: 'interview-1',
        bookingId: 'booking-1',
        type: 'INTERVIEW' as const,
        status: 'REQUESTED' as const,
        requestedByKind: 'CUSTOMER',
        requestedByUserId: 'customer-user-1',
        preferredAt: new Date(futureIso),
        scheduledAt: null,
        proposedAt: null,
        proposedByKind: null,
        note: null,
        declineReason: null,
        cancelReason: null,
        outcomeNote: null,
        completedAt: null,
        cancelledAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const mockBookingRepo = {
        transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
        lock: jest.fn(() => Promise.resolve({ ...baseBooking })),
        addEvent: jest.fn(() => Promise.resolve(undefined)),
      };
      const mockRepo = {
        findOpen: jest.fn(() => Promise.resolve(null)),
        findById: jest.fn(() => Promise.resolve({ ...createdRow })),
        hasConfirmedSlotConflict: jest.fn(() => Promise.resolve(slotTaken)),
        create: jest.fn(() => Promise.resolve({ ...createdRow })),
        update: jest.fn(() => Promise.resolve({ ...createdRow })),
      };
      const mockWorkers = {
        requireRefById: jest.fn(() => Promise.resolve({ id: 'worker-1', userId: 'worker-user-1' })),
      };
      const mockAudit = { record: jest.fn(() => Promise.resolve(undefined)) };
      const mockOutbox = { notify: jest.fn(() => Promise.resolve(undefined)) };

      const service = new InterviewService(
        mockBookingRepo as never,
        mockRepo as never,
        {} as never,
        mockWorkers as never,
        mockAudit as never,
        mockOutbox as never,
        {} as never,
      );

      return { service, mockRepo };
    }

    it('throws 409 SLOT_TAKEN when requesting a slot already confirmed for the worker', async () => {
      const { service } = makeInterviewService(true);
      try {
        await service.request(
          'booking-1',
          { bookingId: 'booking-1', type: 'INTERVIEW', preferredAt: futureIso },
          { kind: 'CUSTOMER', userId: 'customer-user-1' },
        );
        throw new Error('Expected SLOT_TAKEN');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainException);
        const domainErr = err as DomainException;
        expect(domainErr.getStatus()).toBe(HttpStatus.CONFLICT);
        expect(domainErr.code).toBe(InterviewErrorCode.SLOT_TAKEN);
      }
    });

    it('creates the interview when the slot is free', async () => {
      const { service, mockRepo } = makeInterviewService(false);
      const res = await service.request(
        'booking-1',
        { bookingId: 'booking-1', type: 'INTERVIEW', preferredAt: futureIso },
        { kind: 'CUSTOMER', userId: 'customer-user-1' },
      );
      expect(mockRepo.create).toHaveBeenCalled();
      expect(res.id).toBe('interview-1');
    });

    it('throws 409 SLOT_TAKEN when rescheduling to a slot already confirmed for the worker', async () => {
      const { service } = makeInterviewService(true);
      const otherFutureIso = new Date(Date.now() + 48 * 60 * 60_000).toISOString();
      try {
        await service.reschedule(
          'interview-1',
          { preferredAt: otherFutureIso },
          { kind: 'CUSTOMER', userId: 'customer-user-1' },
        );
        throw new Error('Expected SLOT_TAKEN');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainException);
        const domainErr = err as DomainException;
        expect(domainErr.getStatus()).toBe(HttpStatus.CONFLICT);
        expect(domainErr.code).toBe(InterviewErrorCode.SLOT_TAKEN);
      }
    });
  });

  describe('DEF_015: interview timeline Confirmed timestamp', () => {
    it('uses updatedAt (not future scheduledAt) for Confirmed entry when CONFIRMED, and null when COMPLETED', () => {
      const createdAt = new Date('2026-12-11T10:51:08.009Z');
      const confirmedAt = new Date('2026-12-11T11:05:00.000Z');
      const futureScheduledAt = new Date('2026-12-13T05:30:00.000Z');
      const completedAt = new Date('2026-12-13T06:00:00.000Z');

      const confirmedView = toInterviewView(
        {
          id: 'iv-1',
          bookingId: 'b-1',
          type: 'INTERVIEW',
          status: 'CONFIRMED',
          requestedByKind: 'CUSTOMER',
          requestedByUserId: 'cust-1',
          preferredAt: futureScheduledAt,
          scheduledAt: futureScheduledAt,
          proposedAt: null,
          proposedByKind: null,
          note: null,
          declineReason: null,
          cancelReason: null,
          outcomeNote: null,
          completedAt: null,
          cancelledAt: null,
          createdAt,
          updatedAt: confirmedAt,
        },
        'WORKER',
      );
      const confirmedEntry = confirmedView.timeline.find((e) => e.title === 'Confirmed');
      expect(confirmedEntry?.at).toEqual(confirmedAt);
      expect(confirmedEntry?.at).not.toEqual(futureScheduledAt);

      const completedView = toInterviewView(
        {
          id: 'iv-1',
          bookingId: 'b-1',
          type: 'INTERVIEW',
          status: 'COMPLETED',
          requestedByKind: 'CUSTOMER',
          requestedByUserId: 'cust-1',
          preferredAt: futureScheduledAt,
          scheduledAt: futureScheduledAt,
          proposedAt: null,
          proposedByKind: null,
          note: null,
          declineReason: null,
          cancelReason: null,
          outcomeNote: 'Good',
          completedAt,
          cancelledAt: null,
          createdAt,
          updatedAt: completedAt,
        },
        'WORKER',
      );
      const completedConfirmedEntry = completedView.timeline.find((e) => e.title === 'Confirmed');
      expect(completedConfirmedEntry?.at).toBeNull();
    });
  });
});
