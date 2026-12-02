import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PermissionCode,
  SUPER_ADMIN_ONLY_PERMISSION_CODES,
  SUPER_ADMIN_PERMISSION_CODES,
} from '../users/rbac.constants';
import type { AuditService } from '../../common/audit/audit.service';
import type { OutboxService } from '../../common/outbox/outbox.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { MalwareScanner } from '../../integrations/malware/malware-scanner';
import type { StorageProvider } from '../../integrations/storage/storage-provider.interface';
import type { Prisma } from '../../generated/prisma/client';
import type { AlertsService } from '../alerts/alerts.service';
import type { UsersService } from '../users/users.service';
import type { WorkersService } from '../workers/workers.service';
import { ReopenCheckDto } from './dto/verification.dto';
import type { CheckRecord, VerificationRepository } from './verification.repository';
import { VerificationErrorCode, VerificationService } from './verification.service';

describe('Verification Reopen — Super Admin Only (unit)', () => {
  const CHECK_ID = '11111111-1111-4111-8111-111111111111';
  const WORKER_ID = '22222222-2222-4222-8222-222222222222';

  const makeCheck = (overrides: Partial<CheckRecord> = {}): CheckRecord => ({
    id: CHECK_ID,
    workerId: WORKER_ID,
    checkType: 'IDENTITY',
    status: 'REJECTED',
    submittedAt: new Date('2026-12-01T10:00:00Z'),
    reviewedAt: new Date('2026-12-01T11:00:00Z'),
    reviewerUserId: 'verifier-1',
    claimedAt: new Date('2026-12-01T10:30:00Z'),
    lastActivityAt: new Date('2026-12-01T11:00:00Z'),
    rejectionCode: 'BLURRY_IMAGE',
    remarks: 'Image is too blurry',
    recheckAt: null,
    maskedDocumentNumber: null,
    documentExpiresOn: null,
    ...overrides,
  });

  const makeService = (check: CheckRecord | null) => {
    const repo = {
      transaction: jest
        .fn()
        .mockImplementation(<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
          return fn({} as Prisma.TransactionClient);
        }),
      lockCheck: jest.fn().mockResolvedValue(check),
      addNote: jest.fn().mockResolvedValue(undefined),
      updateCheck: jest.fn().mockResolvedValue(undefined),
      addEvent: jest.fn().mockResolvedValue(undefined),
      getRequirements: jest.fn().mockResolvedValue(['IDENTITY']),
      listChecks: jest.fn().mockResolvedValue(check ? [{ ...check, status: 'SUBMITTED' }] : []),
      listDocuments: jest.fn().mockResolvedValue([]),
      listEvents: jest.fn().mockResolvedValue([]),
      listNotes: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<VerificationRepository>;

    const audit = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditService>;

    const workers = {
      requireRefById: jest.fn().mockResolvedValue({
        workerId: WORKER_ID,
        userId: 'user-w1',
        onboardingStatus: 'SUBMITTED',
        applicationReference: 'SEVA00000001',
        signedOffAt: null,
        activatedAt: null,
      }),
      hasCategoryCode: jest.fn().mockResolvedValue(false),
    } as unknown as WorkersService;

    const svc = new VerificationService(
      repo,
      workers,
      audit,
      {} as AppConfigService,
      { notify: jest.fn().mockResolvedValue(undefined) } as unknown as OutboxService,
      {} as AlertsService,
      {} as UsersService,
      {} as StorageProvider,
      {} as MalwareScanner,
    );

    return { svc, repo, audit };
  };

  it('RBAC: verification.reopen is Super-Admin-only and absent from other default roles', () => {
    expect(SUPER_ADMIN_ONLY_PERMISSION_CODES).toContain(PermissionCode.VERIFICATION_REOPEN);
    expect(SUPER_ADMIN_PERMISSION_CODES).toContain(PermissionCode.VERIFICATION_REOPEN);
    for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      expect({ role, hasReopen: perms.includes(PermissionCode.VERIFICATION_REOPEN) }).toEqual({
        role,
        hasReopen: false,
      });
    }
  });

  it('ReopenCheckDto requires a non-empty trimmed reason', async () => {
    const empty = plainToInstance(ReopenCheckDto, { reason: '   ' });
    expect(await validate(empty)).not.toHaveLength(0);

    const missing = plainToInstance(ReopenCheckDto, {});
    expect(await validate(missing)).not.toHaveLength(0);

    const valid = plainToInstance(ReopenCheckDto, {
      reason: '  Reconsidering after applicant clarification  ',
    });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.reason).toBe('Reconsidering after applicant clarification');
  });

  it('reopens a non-terminal REJECTED check to SUBMITTED, records note, event and audit', async () => {
    const { svc, repo, audit } = makeService(makeCheck());
    await svc.reopen(
      CHECK_ID,
      { reason: 'Administrative reconsideration' },
      {
        userId: 'super-1',
        roles: ['SUPER_ADMIN'],
        permissions: [PermissionCode.VERIFICATION_REOPEN],
      },
    );

    expect(repo.addNote).toHaveBeenCalledWith(
      expect.objectContaining({
        checkId: CHECK_ID,
        kind: 'REVIEW',
        body: 'Reopened by Super Admin: Administrative reconsideration',
        authorUserId: 'super-1',
      }),
      expect.anything(),
    );
    expect(repo.updateCheck).toHaveBeenCalledWith(
      CHECK_ID,
      expect.objectContaining({
        status: 'SUBMITTED',
        reviewerUserId: null,
        claimedAt: null,
        rejectionCode: null,
      }),
      expect.anything(),
    );
    expect(repo.addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        checkId: CHECK_ID,
        fromStatus: 'REJECTED',
        toStatus: 'SUBMITTED',
        actorUserId: 'super-1',
        remarks: 'Administrative reconsideration',
      }),
      expect.anything(),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'verification.reopen',
        entityId: CHECK_ID,
        actorId: 'super-1',
      }),
      expect.anything(),
    );
  });

  it.each(['CRIMINAL_RECORD_DISQUALIFIED', 'SUSPECTED_TAMPERING'] as const)(
    'rejects terminal rejection %s with 422 CHECK_DISQUALIFIED',
    async (rejectionCode) => {
      const { svc, repo } = makeService(makeCheck({ rejectionCode }));
      await expect(
        svc.reopen(
          CHECK_ID,
          { reason: 'Attempt to reopen terminal' },
          {
            userId: 'super-1',
            roles: ['SUPER_ADMIN'],
            permissions: [PermissionCode.VERIFICATION_REOPEN],
          },
        ),
      ).rejects.toMatchObject({
        code: VerificationErrorCode.CHECK_DISQUALIFIED,
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(repo.updateCheck).not.toHaveBeenCalled();
    },
  );

  it.each(['SUBMITTED', 'IN_REVIEW', 'APPROVED'] as const)(
    'rejects non-REJECTED check (%s) with 409 INVALID_TRANSITION',
    async (status) => {
      const { svc, repo } = makeService(makeCheck({ status, rejectionCode: null }));
      await expect(
        svc.reopen(
          CHECK_ID,
          { reason: 'Attempt to reopen non-rejected' },
          {
            userId: 'super-1',
            roles: ['SUPER_ADMIN'],
            permissions: [PermissionCode.VERIFICATION_REOPEN],
          },
        ),
      ).rejects.toMatchObject({
        code: VerificationErrorCode.INVALID_TRANSITION,
        status: HttpStatus.CONFLICT,
      });
      expect(repo.updateCheck).not.toHaveBeenCalled();
    },
  );

  it('returns 404 CHECK_NOT_FOUND for unknown checkId', async () => {
    const { svc } = makeService(null);
    await expect(
      svc.reopen(
        CHECK_ID,
        { reason: 'Unknown check' },
        {
          userId: 'super-1',
          roles: ['SUPER_ADMIN'],
          permissions: [PermissionCode.VERIFICATION_REOPEN],
        },
      ),
    ).rejects.toMatchObject({
      code: VerificationErrorCode.CHECK_NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });
  });
});
