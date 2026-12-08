import { DomainException } from '../../common/errors/domain.exception';
import { STALE_VERSION, etagOf } from '../../common/concurrency/if-match';
import {
  AdminRoleCode,
  DEFAULT_ROLE_PERMISSIONS,
  PermissionCode,
  SUPER_ADMIN_PERMISSION_CODES,
} from '../users/rbac.constants';
import { WorkersService } from './workers.service';

describe('BUG-64 — Support Executive emergency contact update workflow', () => {
  it('grants worker.emergency_contact.update to SUPPORT_EXECUTIVE, OPERATIONS_ADMIN, and SUPER_ADMIN', () => {
    expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.SUPPORT_EXECUTIVE]).toContain(
      PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    );
    expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.OPERATIONS_ADMIN]).toContain(
      PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    );
    expect(SUPER_ADMIN_PERMISSION_CODES).toContain(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE);
    expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.VERIFICATION_EXECUTIVE]).not.toContain(
      PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    );
  });

  const makeService = (overrides?: {
    ownerMobile?: string;
    existingEmergencyContact?: { name: string; mobile: string } | null;
  }) => {
    const updatedAt = new Date('2026-12-07T09:00:00.000Z');
    const currentRecord = {
      id: 'worker-1',
      userId: 'user-1',
      name: 'Ramesh Kumar',
      dateOfBirth: null,
      gender: null,
      onboardingStatus: 'SUBMITTED' as const,
      submittedAt: updatedAt,
      applicationReference: 'SEVA00000042',
      applicationRejection: null,
      signedOffAt: null,
      activatedAt: null,
      experienceMonths: 24,
      expectedSalary: 15000,
      preferredLanguage: 'hi',
      address: null,
      emergencyContact: overrides?.existingEmergencyContact ?? null,
      previousEmployer: null,
      hasProfilePhoto: false,
      criminalDeclaration: null,
      blacklist: null,
      languages: ['hi'],
      categoryIds: [],
      skillExperiences: [],
      categoryPreferences: [],
      createdAt: updatedAt,
      updatedAt,
    };

    const repository = {
      transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
      lock: jest.fn().mockResolvedValue(true),
      findById: jest.fn().mockResolvedValue(currentRecord),
      updateScalars: jest.fn().mockResolvedValue(currentRecord),
    };
    const users = {
      findById: jest.fn().mockResolvedValue({
        id: 'user-1',
        mobile: overrides?.ownerMobile ?? '9999999999',
        email: null,
        status: 'ACTIVE',
      }),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const categories = { findByIds: jest.fn().mockResolvedValue([]) };

    const service = new WorkersService(
      repository as never,
      categories as never,
      users as never,
      audit as never,
      { supportedLanguages: ['hi', 'en'] } as never,
      { register: jest.fn(), missingFor: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      {} as never,
    );

    return { service, repository, audit, updatedAt };
  };

  it('updates emergency contact, records audit with actor/ticket without PII phone, and redacts contact in AdminWorkerDetail', async () => {
    const { service, repository, audit, updatedAt } = makeService({
      existingEmergencyContact: { name: 'Old Contact', mobile: '9111111111' },
    });

    const detail = await service.adminUpdateEmergencyContact(
      'worker-1',
      {
        name: 'Lakshmi Devi',
        mobile: '9876543210',
        supportTicketId: 'ticket-123',
      },
      { userId: 'support-1', roles: ['SUPPORT_EXECUTIVE'] },
      etagOf(updatedAt),
    );

    expect(repository.updateScalars).toHaveBeenCalledWith(
      'worker-1',
      {
        emergencyContactName: 'Lakshmi Devi',
        emergencyContactMobile: '9876543210',
      },
      expect.anything(),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'worker.emergency_contact_update',
        entityType: 'worker_profile',
        entityId: 'worker-1',
        actorId: 'support-1',
        actorRole: 'SUPPORT_EXECUTIVE',
        metadata: {
          hadPreviousContact: true,
          supportTicketId: 'ticket-123',
        },
      }),
      expect.anything(),
    );
    expect(detail.emergencyContact).toBeNull();
    expect(detail.hasEmergencyContact).toBe(true);
  });

  it('rejects emergency contact mobile matching worker registered mobile', async () => {
    const { service, repository, updatedAt } = makeService({ ownerMobile: '9876543210' });

    await expect(
      service.adminUpdateEmergencyContact(
        'worker-1',
        { name: 'Self', mobile: '9876543210' },
        { userId: 'support-1', roles: ['SUPPORT_EXECUTIVE'] },
        etagOf(updatedAt),
      ),
    ).rejects.toThrow(DomainException);
    expect(repository.updateScalars).not.toHaveBeenCalled();
  });

  it('rejects stale If-Match header with STALE_VERSION', async () => {
    const { service, repository } = makeService();

    let caught: unknown;
    try {
      await service.adminUpdateEmergencyContact(
        'worker-1',
        { name: 'Lakshmi Devi', mobile: '9876543210' },
        { userId: 'support-1', roles: ['SUPPORT_EXECUTIVE'] },
        etagOf(new Date('2026-01-01T00:00:00.000Z')),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DomainException);
    expect((caught as DomainException).code).toBe(STALE_VERSION);
    expect(repository.updateScalars).not.toHaveBeenCalled();
  });

  describe('Verification Executive emergency contact reveal RBAC & service', () => {
    it('grants worker.reveal_emergency_contact to SUPER_ADMIN and VERIFICATION_EXECUTIVE, and denies OPERATIONS_ADMIN and SUPPORT_EXECUTIVE', () => {
      expect(SUPER_ADMIN_PERMISSION_CODES).toContain(
        PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
      );
      expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.VERIFICATION_EXECUTIVE]).toContain(
        PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
      );
      expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.OPERATIONS_ADMIN]).not.toContain(
        PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
      );
      expect(DEFAULT_ROLE_PERMISSIONS[AdminRoleCode.SUPPORT_EXECUTIVE]).not.toContain(
        PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
      );
    });

    it('reveals emergency contact and records audit log with reason without exposing contact PII in audit metadata', async () => {
      const { service, audit } = makeService({
        existingEmergencyContact: { name: 'Lakshmi Devi', mobile: '+919876543210' },
      });

      const revealed = await service.revealEmergencyContact(
        'worker-1',
        'Verifying submitted emergency contact for KYC dossier',
        { userId: 'verifier-1', roles: ['VERIFICATION_EXECUTIVE'] },
      );

      expect(revealed).toEqual({ name: 'Lakshmi Devi', mobile: '+919876543210' });
      expect(audit.record).toHaveBeenCalledWith({
        action: 'worker.emergency_contact_reveal',
        entityType: 'worker_profile',
        entityId: 'worker-1',
        actorId: 'verifier-1',
        actorRole: 'VERIFICATION_EXECUTIVE',
        metadata: { reason: 'Verifying submitted emergency contact for KYC dossier' },
      });
    });

    it('rejects reveal when emergency contact is missing or reason is too short', async () => {
      const { service, audit } = makeService({ existingEmergencyContact: null });

      await expect(
        service.revealEmergencyContact('worker-1', 'abc', {
          userId: 'verifier-1',
          roles: ['VERIFICATION_EXECUTIVE'],
        }),
      ).rejects.toThrow(DomainException);

      await expect(
        service.revealEmergencyContact('worker-1', 'Valid verification reason', {
          userId: 'verifier-1',
          roles: ['VERIFICATION_EXECUTIVE'],
        }),
      ).rejects.toThrow(DomainException);

      expect(audit.record).not.toHaveBeenCalled();
    });
  });
});
