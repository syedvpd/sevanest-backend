import { ArgumentMetadata } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import { createValidationPipe } from '../../common/pipes/validation.pipe';
import { indiaToday } from '../../common/time/india';
import { AvailabilityService } from '../availability/availability.service';
import { UpdateAvailabilityDto } from '../availability/dto/availability.dto';
import { notificationContent } from '../notifications/notifications.service';
import { CreateTicketDto } from '../support/dto/support.dto';
import { WorkersService } from './workers.service';

describe('Worker app defect fixes (DEF-001, DEF-002, DEF-016, DEF-021)', () => {
  describe('DEF-001: Worker age >= 18 validation', () => {
    function makeWorkersService() {
      const mockRepo = {
        findByUserId: jest.fn(() => Promise.resolve(null)),
        transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
        create: jest.fn(),
        update: jest.fn(),
      };
      const service = new WorkersService(
        mockRepo as never,
        {} as never,
        {} as never,
        { record: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      return { service };
    }

    it('rejects dateOfBirth under 18 years old', async () => {
      const { service } = makeWorkersService();
      const [y, m, d] = indiaToday().split('-').map(Number);
      const underageDob = `${y - 17}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      await expect(
        service.createMyProfile('user-1', { name: 'Test Worker', dateOfBirth: underageDob }),
      ).rejects.toBeInstanceOf(DomainException);
    });
  });

  describe('DEF-002: Availability top-level availableDays & chargePeriod', () => {
    it('accepts top-level availableDays and chargePeriod in UpdateAvailabilityDto', async () => {
      const pipe = createValidationPipe();
      const meta: ArgumentMetadata = { type: 'body', metatype: UpdateAvailabilityDto };
      const dto = (await pipe.transform(
        { availableDays: ['MON', 'WED', 'FRI'], chargePeriod: 'MONTHLY' },
        meta,
      )) as UpdateAvailabilityDto;
      expect(dto.availableDays).toEqual(['MON', 'WED', 'FRI']);
      expect(dto.chargePeriod).toBe('MONTHLY');
    });

    it('persists top-level availableDays and chargePeriod to active preferences', async () => {
      const record = {
        engagementPreference: 'PART_TIME',
        engagementPreferences: ['PART_TIME'],
        categoryPreferences: [],
        arrangements: [
          {
            engagementPreference: 'PART_TIME',
            expectedSalary: null,
            chargePeriod: 'MONTHLY',
            availableDays: ['MON', 'TUE'],
            shiftPreference: null,
            windows: [],
          },
        ],
        areas: [],
        windows: [],
        roleAvailabilities: [],
      };
      const mockRepo = {
        transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb({})),
        lockWorker: jest.fn(() => Promise.resolve(undefined)),
        currentPreferences: jest.fn(() => Promise.resolve(['PART_TIME'])),
        upsertArrangement: jest.fn(() => Promise.resolve(undefined)),
        get: jest.fn(() => Promise.resolve(record)),
      };
      const service = new AvailabilityService(
        mockRepo as never,
        {} as never,
        { requireRefByUserId: jest.fn(() => Promise.resolve({ workerId: 'worker-1' })) } as never,
        {} as never,
        { record: jest.fn(() => Promise.resolve(undefined)) } as never,
      );
      const res = await service.updateMine('user-1', {
        availableDays: ['MON', 'TUE'],
        chargePeriod: 'MONTHLY',
      });
      expect(mockRepo.upsertArrangement).toHaveBeenCalledWith(
        'worker-1',
        {
          engagementPreference: 'PART_TIME',
          availableDays: ['MON', 'TUE'],
          chargePeriod: 'MONTHLY',
        },
        expect.anything(),
      );
      expect(res.availableDays).toEqual(['MON', 'TUE']);
      expect(res.chargePeriod).toBe('MONTHLY');
    });
  });

  describe('DEF-016: Notification body formatting', () => {
    it('formats UTC timestamps to IST and enum values to readable text', () => {
      const content = notificationContent(
        {
          title: 'Interview or trial scheduled',
          body: 'Your {{scheduleType}} is scheduled for {{scheduledAt}}.',
        },
        'INTERVIEW_TRIAL_SCHEDULED',
        { scheduleType: 'INTERVIEW', scheduledAt: '2026-11-03T04:30:00.000Z' },
      );
      expect(content.body).toContain('Your interview is scheduled for');
      expect(content.body).toContain('IST');
      expect(content.body).not.toContain('2026-11-03T04:30:00.000Z');
      expect(content.body).not.toContain('INTERVIEW');
    });
  });

  describe('DEF-021: Support CreateSupportTicketDto bookingReference', () => {
    it('accepts a valid UUID bookingReference and rejects non-UUIDs', async () => {
      const pipe = createValidationPipe();
      const meta: ArgumentMetadata = { type: 'body', metatype: CreateTicketDto };
      const validId = '11111111-1111-4111-8111-111111111111';
      const dto = (await pipe.transform(
        {
          categoryId: validId,
          description: 'Need help with this booking',
          bookingReference: validId,
        },
        meta,
      )) as CreateTicketDto;
      expect(dto.bookingReference).toBe(validId);

      await expect(
        pipe.transform(
          {
            categoryId: validId,
            description: 'Need help with this booking',
            bookingReference: 'BK-123',
          },
          meta,
        ),
      ).rejects.toBeInstanceOf(DomainException);
    });
  });
});
