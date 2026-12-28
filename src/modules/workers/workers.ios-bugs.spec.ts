import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DomainException } from '../../common/errors/domain.exception';
import type { UsersService } from '../users/users.service';
import { UpdateWorkerProfileDto, WorkerAddressDto } from './dto/workers.dto';
import { WorkersService } from './workers.service';
import type { WorkersRepository, WorkerRecord } from './workers.repository';
import type { ServiceCategoriesService } from '../service-categories/service-categories.service';
import type { AuditService } from '../../common/audit/audit.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { WorkerSubmissionRegistry } from './worker-submission.registry';
import type { WorkerBlacklistHooks } from './worker-blacklist.hooks';
import type { MapsProvider } from '../../integrations/maps/maps-provider.interface';
import type { Prisma } from '../../generated/prisma/client';
import type { UserRecord } from '../users/users.types';

describe('Worker iOS Bugs — Address, Per-Service Experience, Profile & Email (BUG-006, 007, 023, 024)', () => {
  const CAT_DRIVER = '11111111-1111-4111-8111-111111111111';
  const CAT_COOK = '22222222-2222-4222-8222-222222222222';
  const CAT_UNSELECTED = '33333333-3333-4333-8333-333333333333';

  let service: WorkersService;
  let mockRepo: jest.Mocked<Partial<WorkersRepository>>;
  let mockUsers: jest.Mocked<Partial<UsersService>>;
  let mockCategories: jest.Mocked<Partial<ServiceCategoriesService>>;

  const baseWorker = (overrides: Partial<WorkerRecord> = {}): WorkerRecord => ({
    id: 'worker-1',
    userId: 'user-1',
    name: 'Ramesh Kumar',
    dateOfBirth: '1995-08-15',
    gender: 'MALE',
    onboardingStatus: 'DRAFT',
    submittedAt: null,
    applicationReference: null,
    applicationRejection: null,
    signedOffAt: null,
    activatedAt: null,
    experienceMonths: null,
    expectedSalary: 20000,
    chargePeriod: null,
    preferredLanguage: 'hi',
    address: { line: '12 Main Rd', area: 'Madhapur', city: 'Hyderabad', pincode: '500081' },
    emergencyContact: { name: 'Sita Devi', mobile: '+919876543210', relationship: null },
    previousEmployer: null,
    hasProfilePhoto: false,
    criminalDeclaration: null,
    blacklist: null,
    languages: ['en', 'hi'],
    categoryIds: [CAT_DRIVER, CAT_COOK],
    skillExperiences: [
      { categoryId: CAT_DRIVER, experienceMonths: 60 },
      { categoryId: CAT_COOK, experienceMonths: 12 },
    ],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  });

  const mockUser: UserRecord = {
    id: 'user-1',
    mobile: '+919876543210',
    status: 'ACTIVE',
    type: 'WORKER',
    email: 'ramesh@example.com',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    mockRepo = {
      transaction: jest
        .fn()
        .mockImplementation(<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
          return fn({} as Prisma.TransactionClient);
        }),
      findByUserId: jest.fn().mockResolvedValue(baseWorker()),
      findById: jest.fn().mockResolvedValue(baseWorker()),
      lock: jest.fn().mockResolvedValue(true),
      updateScalars: jest.fn().mockResolvedValue(undefined),
      replaceLanguages: jest.fn().mockResolvedValue(undefined),
      addSkills: jest.fn().mockResolvedValue(undefined),
      removeSkills: jest.fn().mockResolvedValue(undefined),
      setSkillExperiences: jest.fn().mockResolvedValue(undefined),
    };
    mockUsers = {
      findById: jest.fn().mockResolvedValue(mockUser),
    };
    mockCategories = {
      assertAssignable: jest.fn().mockResolvedValue(undefined),
      findByIds: jest.fn().mockResolvedValue([
        {
          id: CAT_DRIVER,
          code: 'DRIVER',
          name: 'Driver',
          description: null,
          isEnabled: true,
          imageKey: null,
        },
        {
          id: CAT_COOK,
          code: 'COOK',
          name: 'Cook',
          description: null,
          isEnabled: true,
          imageKey: null,
        },
      ]),
    };

    service = new WorkersService(
      mockRepo as WorkersRepository,
      mockCategories as ServiceCategoriesService,
      mockUsers as UsersService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {
        supportedLanguages: ['en', 'hi', 'te'],
        profilePhotoRequired: false,
      } as unknown as AppConfigService,
      { missingFor: jest.fn().mockResolvedValue([]) } as unknown as WorkerSubmissionRegistry,
      {} as WorkerBlacklistHooks,
      { geocode: jest.fn().mockResolvedValue(null) } as unknown as MapsProvider,
    );
  });

  describe('BUG-IOS-WA-006: WorkerAddressDto validation', () => {
    it('accepts valid city, area (including Sector 14), and 6-digit pincode', async () => {
      const dto = plainToInstance(WorkerAddressDto, {
        line: 'Plot 12, Road 3',
        area: 'Sector 14',
        city: 'Hyderabad',
        pincode: '500081',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rejects numeric/invalid city, symbol-only area, and invalid pincode', async () => {
      const dto = plainToInstance(WorkerAddressDto, {
        line: 'Plot 12',
        area: '12345',
        city: '12345',
        pincode: '000123',
      });
      const errors = await validate(dto);
      const fields = errors.map((e) => e.property).sort();
      expect(fields).toEqual(['area', 'city', 'pincode']);
    });
  });

  describe('BUG-IOS-WA-007: Per-service experience', () => {
    it('returns per-service experienceMonths on categories and satisfies submission without global experience', async () => {
      const profile = await service.getMyProfile('user-1');
      expect(profile.categories).toEqual([
        { id: CAT_DRIVER, code: 'DRIVER', name: 'Driver', isEnabled: true, experienceMonths: 60 },
        { id: CAT_COOK, code: 'COOK', name: 'Cook', isEnabled: true, experienceMonths: 12 },
      ]);
      expect(profile.missingForSubmission).not.toContain('experience');
    });

    it('rejects duplicate categoryId in skillExperiences', async () => {
      const dto: UpdateWorkerProfileDto = {
        skillExperiences: [
          { categoryId: CAT_DRIVER, experienceMonths: 24 },
          { categoryId: CAT_DRIVER, experienceMonths: 36 },
        ],
      };
      await expect(service.updateMyProfile('user-1', dto)).rejects.toThrow(DomainException);
    });

    it('rejects experience for an unselected category', async () => {
      const dto: UpdateWorkerProfileDto = {
        skillExperiences: [{ categoryId: CAT_UNSELECTED, experienceMonths: 24 }],
      };
      await expect(service.updateMyProfile('user-1', dto)).rejects.toThrow(DomainException);
    });

    it('persists per-service experience via setMyCategories with skills', async () => {
      await service.setMyCategories('user-1', {
        skills: [
          { categoryId: CAT_DRIVER, experienceMonths: 48 },
          { categoryId: CAT_COOK, experienceMonths: 24 },
        ],
      });
      expect(mockRepo.setSkillExperiences).toHaveBeenCalledWith(
        'worker-1',
        [
          { categoryId: CAT_DRIVER, experienceMonths: 48 },
          { categoryId: CAT_COOK, experienceMonths: 24 },
        ],
        expect.anything(),
      );
    });
  });

  describe('BUG-IOS-WA-023 & BUG-IOS-WA-024: Personal details on worker profile', () => {
    it('returns unmasked mobile and email on worker profile', async () => {
      const profile = await service.getMyProfile('user-1');
      expect(profile.mobile).toBe('+919876543210');
      expect(profile.email).toBe('ramesh@example.com');
    });
  });
});
