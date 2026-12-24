import { DomainException } from '../../common/errors/domain.exception';
import type { AuditService } from '../../common/audit/audit.service';
import type { Prisma } from '../../generated/prisma/client';
import type { WorkersService } from '../workers/workers.service';
import type { WorkerSubmissionRegistry } from '../workers/worker-submission.registry';
import { AvailabilityService } from './availability.service';
import type { AvailabilityRepository, WorkerAvailabilityRecord } from './availability.repository';
import type { ServiceAreasService } from './service-areas.service';
import { requiresTimeWindowsForSubmission } from './domain/time-windows';

describe('Availability iOS Bugs — Multi-Arrangements, Arrangement Pay/Schedule & Role Timings (BUG-008, 009, 031)', () => {
  const CAT_DRIVER = '11111111-1111-4111-8111-111111111111';
  const CAT_BABYSITTER = '22222222-2222-4222-8222-222222222222';
  const CAT_UNSELECTED = '33333333-3333-4333-8333-333333333333';

  let service: AvailabilityService;
  let mockRepo: jest.Mocked<Partial<AvailabilityRepository>>;
  let mockWorkers: jest.Mocked<Partial<WorkersService>>;

  const emptyRecord: WorkerAvailabilityRecord = {
    engagementPreference: 'FULL_TIME',
    engagementPreferences: ['FULL_TIME', 'HOURLY'],
    categoryPreferences: [
      { categoryId: CAT_DRIVER, engagementPreferences: ['HOURLY', 'DAILY'] },
      { categoryId: CAT_BABYSITTER, engagementPreferences: ['FULL_TIME'] },
    ],
    arrangements: [
      {
        engagementPreference: 'FULL_TIME',
        expectedSalary: 22000,
        availableDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        shiftPreference: 'MORNING',
        windows: [{ startMinute: 480, endMinute: 1080 }],
      },
      {
        engagementPreference: 'HOURLY',
        expectedSalary: 250,
        availableDays: ['SAT', 'SUN'],
        shiftPreference: 'FLEXIBLE',
        windows: [{ startMinute: 540, endMinute: 780 }],
      },
    ],
    areas: [
      {
        id: 'area-1',
        name: 'Madhapur',
        city: 'Hyderabad',
        isEnabled: true,
        pincodes: ['500081'],
        centerLatitude: null,
        centerLongitude: null,
        radiusMeters: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    windows: [],
    roleAvailabilities: [
      { categoryId: CAT_DRIVER, windows: [{ startMinute: 480, endMinute: 720 }] },
      { categoryId: CAT_BABYSITTER, windows: [{ startMinute: 840, endMinute: 1080 }] },
    ],
  };

  beforeEach(() => {
    mockRepo = {
      transaction: jest
        .fn()
        .mockImplementation(<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
          return fn({} as Prisma.TransactionClient);
        }),
      lockWorker: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue(emptyRecord),
      currentPreferences: jest.fn().mockResolvedValue(['FULL_TIME']),
      setPreference: jest.fn().mockResolvedValue(undefined),
      setPreferences: jest.fn().mockResolvedValue(undefined),
      upsertArrangement: jest.fn().mockResolvedValue(undefined),
      replaceArrangementWindows: jest.fn().mockResolvedValue(undefined),
      replaceRoleWindows: jest.fn().mockResolvedValue(undefined),
      replaceCategoryEngagements: jest.fn().mockResolvedValue(undefined),
      replaceWindows: jest.fn().mockResolvedValue(undefined),
      currentWindows: jest.fn().mockResolvedValue([]),
      preferredAreaIds: jest.fn().mockResolvedValue(['area-1']),
      removeAreas: jest.fn().mockResolvedValue(undefined),
      addAreas: jest.fn().mockResolvedValue(undefined),
    };
    mockWorkers = {
      requireRefByUserId: jest.fn().mockResolvedValue({
        workerId: 'worker-1',
        userId: 'user-1',
        onboardingStatus: 'DRAFT',
        applicationReference: null,
        signedOffAt: null,
        activatedAt: null,
      }),
      getCategoryIds: jest.fn().mockResolvedValue([CAT_DRIVER, CAT_BABYSITTER]),
    };

    service = new AvailabilityService(
      mockRepo as AvailabilityRepository,
      {
        assertAssignable: jest.fn().mockResolvedValue(undefined),
      } as unknown as ServiceAreasService,
      mockWorkers as WorkersService,
      { register: jest.fn() } as unknown as WorkerSubmissionRegistry,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
    );
  });

  describe('requiresTimeWindowsForSubmission', () => {
    it('does not require timeWindows when only LIVE_IN or FULL_TIME are selected', () => {
      expect(requiresTimeWindowsForSubmission(['LIVE_IN'])).toBe(false);
      expect(requiresTimeWindowsForSubmission(['FULL_TIME', 'LIVE_IN'])).toBe(false);
    });

    it('requires timeWindows when HOURLY or PART_TIME is among selected arrangements', () => {
      expect(requiresTimeWindowsForSubmission(['FULL_TIME', 'HOURLY'])).toBe(true);
      expect(requiresTimeWindowsForSubmission(['PART_TIME'])).toBe(true);
    });
  });

  describe('BUG-IOS-WA-008 & BUG-IOS-WA-009: Multiple arrangements and arrangement-specific pay/schedule', () => {
    it('saves all four work arrangements with independent pay and LIVE_IN without shift/days', async () => {
      await service.updateMine('user-1', {
        engagementPreferences: ['FULL_TIME', 'PART_TIME', 'HOURLY', 'LIVE_IN'],
        arrangements: [
          {
            engagementPreference: 'FULL_TIME',
            expectedSalary: 22000,
            availableDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
            shiftPreference: 'MORNING',
          },
          {
            engagementPreference: 'HOURLY',
            expectedSalary: 300,
            timeWindows: [{ start: '09:00', end: '13:00' }],
          },
          {
            engagementPreference: 'LIVE_IN',
            expectedSalary: 28000,
          },
        ],
      });

      expect(mockRepo.setPreferences).toHaveBeenCalledWith(
        'worker-1',
        ['FULL_TIME', 'PART_TIME', 'HOURLY', 'LIVE_IN'],
        expect.anything(),
      );
      expect(mockRepo.upsertArrangement).toHaveBeenCalledTimes(3);
      expect(mockRepo.replaceArrangementWindows).toHaveBeenCalledWith(
        'worker-1',
        'HOURLY',
        [{ startMinute: 540, endMinute: 780 }],
        expect.anything(),
      );
    });

    it('rejects duplicate engagementPreference in arrangements', async () => {
      await expect(
        service.updateMine('user-1', {
          arrangements: [
            { engagementPreference: 'HOURLY', expectedSalary: 200 },
            { engagementPreference: 'HOURLY', expectedSalary: 300 },
          ],
        }),
      ).rejects.toThrow(DomainException);
    });
  });

  describe('BUG-IOS-WA-031: Role-specific custom availability', () => {
    it('updates one role availability without overwriting others', async () => {
      const res = await service.updateMine('user-1', {
        roleAvailabilities: [
          { categoryId: CAT_DRIVER, timeWindows: [{ start: '08:00', end: '12:00' }] },
        ],
      });

      expect(mockRepo.replaceRoleWindows).toHaveBeenCalledTimes(1);
      expect(mockRepo.replaceRoleWindows).toHaveBeenCalledWith(
        'worker-1',
        CAT_DRIVER,
        [{ startMinute: 480, endMinute: 720 }],
        expect.anything(),
      );
      expect(res.roleAvailabilities).toHaveLength(2);
    });

    it('rejects role availability for an unselected working role', async () => {
      await expect(
        service.updateMine('user-1', {
          roleAvailabilities: [
            { categoryId: CAT_UNSELECTED, timeWindows: [{ start: '09:00', end: '12:00' }] },
          ],
        }),
      ).rejects.toThrow(DomainException);
      expect(mockRepo.replaceRoleWindows).not.toHaveBeenCalled();
    });
  });

  describe('BUG-46: Category-specific engagement preferences', () => {
    it('updates one category engagement preferences without overwriting other categories', async () => {
      const res = await service.updateMine('user-1', {
        categoryPreferences: [
          { categoryId: CAT_DRIVER, engagementPreferences: ['HOURLY', 'DAILY'] },
        ],
      });

      expect(mockRepo.replaceCategoryEngagements).toHaveBeenCalledTimes(1);
      expect(mockRepo.replaceCategoryEngagements).toHaveBeenCalledWith(
        'worker-1',
        CAT_DRIVER,
        ['HOURLY', 'DAILY'],
        expect.anything(),
      );
      expect(res.categoryPreferences).toHaveLength(2);
    });

    it('rejects duplicate categoryId in categoryPreferences', async () => {
      await expect(
        service.updateMine('user-1', {
          categoryPreferences: [
            { categoryId: CAT_DRIVER, engagementPreferences: ['HOURLY'] },
            { categoryId: CAT_DRIVER, engagementPreferences: ['DAILY'] },
          ],
        }),
      ).rejects.toThrow(DomainException);
      expect(mockRepo.replaceCategoryEngagements).not.toHaveBeenCalled();
    });

    it('rejects categoryPreferences for an unselected working role', async () => {
      await expect(
        service.updateMine('user-1', {
          categoryPreferences: [{ categoryId: CAT_UNSELECTED, engagementPreferences: ['HOURLY'] }],
        }),
      ).rejects.toThrow(DomainException);
      expect(mockRepo.replaceCategoryEngagements).not.toHaveBeenCalled();
    });
  });
});
