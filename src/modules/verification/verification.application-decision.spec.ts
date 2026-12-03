import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Prisma } from '../../generated/prisma/client';
import { WorkerApplicationDecisionDto } from './dto/verification.dto';
import type { CheckRecord } from './verification.repository';
import { VerificationService, type VerificationActor } from './verification.service';
import { WorkerOnboardingController } from './worker-onboarding.controller';
import type { AuthenticatedUser } from '../../common/decorators/auth.decorators';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PermissionCode,
  SUPER_ADMIN_ONLY_PERMISSION_CODES,
} from '../users/rbac.constants';

describe('BUG-14 worker application decisions', () => {
  const workerId = '11111111-1111-4111-8111-111111111111';
  const ops: VerificationActor = {
    userId: 'ops',
    roles: ['OPERATIONS_ADMIN'],
    permissions: [PermissionCode.WORKER_REJECT],
  };
  const admin: VerificationActor = {
    userId: 'super',
    roles: ['SUPER_ADMIN'],
    permissions: [PermissionCode.WORKER_REJECT, PermissionCode.WORKER_RECONSIDER],
  };
  const dto = { reason: 'Application information could not be confirmed' };
  const make = (checks: CheckRecord[] = []) => {
    const facts = {
      onboardingStatus: 'SUBMITTED',
      signedOffAt: null as Date | null,
      activatedAt: null as Date | null,
      applicationReference: 'SEVA00000001',
      applicationRejection: null as { rejectedAt: Date; reason: string } | null,
    };
    const tx = {} as Prisma.TransactionClient;
    const repo = {
      transaction: jest.fn((work: (tx: Prisma.TransactionClient) => Promise<unknown>) => work(tx)),
      getRequirements: jest.fn().mockResolvedValue(['IDENTITY']),
      listChecks: jest.fn().mockResolvedValue(checks),
      listDocuments: jest.fn().mockResolvedValue([]),
      listEvents: jest.fn().mockResolvedValue([]),
      listNotes: jest.fn().mockResolvedValue([]),
      updateCheck: jest.fn(),
      ensureCheck: jest.fn(),
    };
    const workers = {
      requireRefById: jest.fn(() => Promise.resolve({ workerId, userId: 'worker-user', ...facts })),
      requireRefByUserId: jest.fn(() =>
        Promise.resolve({ workerId, userId: 'worker-user', ...facts }),
      ),
      hasCategoryCode: jest.fn().mockResolvedValue(false),
      lockForVerification: jest.fn().mockResolvedValue(true),
      getActivationFacts: jest.fn(() => Promise.resolve({ ...facts })),
      recordApplicationDecision: jest.fn((_id, decision) => {
        const createdAt = new Date();
        facts.applicationRejection =
          decision.action === 'REJECT' ? { rejectedAt: createdAt, reason: decision.reason } : null;
        return Promise.resolve({ id: 'decision-id', createdAt });
      }),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const outbox = { notify: jest.fn().mockResolvedValue(undefined) };
    type Deps = ConstructorParameters<typeof VerificationService>;
    const svc = new VerificationService(
      repo as unknown as Deps[0],
      workers as unknown as Deps[1],
      audit as unknown as Deps[2],
      {} as Deps[3],
      outbox as unknown as Deps[4],
      {} as Deps[5],
      {} as Deps[6],
      {} as Deps[7],
      {} as Deps[8],
    );
    return { svc, facts, repo, workers, audit, outbox, tx };
  };

  it('reproduces the dossier with zero usable check IDs before rejection', async () => {
    const { svc } = make();
    const dossier = await svc.adminGetWorker(workerId);
    expect(dossier.checks).toHaveLength(7);
    expect(dossier.checks.filter((c) => c.checkId)).toHaveLength(0);
    expect(dossier.applicationStatus).toBe('SUBMITTED');
  });

  it('rejects with zero checks and shares one transaction for decision, audit and notification', async () => {
    const { svc, workers, audit, outbox, repo, tx } = make();
    expect(await svc.rejectWorker(workerId, dto, ops)).toEqual({
      workerId,
      applicationStatus: 'REJECTED',
      applicationRejection: { rejectedAt: expect.any(Date), reason: dto.reason },
    });
    expect(workers.lockForVerification).toHaveBeenCalledWith(workerId, tx);
    expect(workers.recordApplicationDecision).toHaveBeenCalledWith(
      workerId,
      expect.objectContaining({
        action: 'REJECT',
        previousStatus: 'SUBMITTED',
        newStatus: 'REJECTED',
        actorUserId: ops.userId,
      }),
      tx,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'worker.reject',
        metadata: expect.not.objectContaining({ reason: expect.anything() }),
      }),
      tx,
    );
    expect(outbox.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'WORKER_APPLICATION_REJECTED',
        recipients: ['worker-user'],
      }),
      tx,
    );
    expect(repo.updateCheck).not.toHaveBeenCalled();
    expect(repo.ensureCheck).not.toHaveBeenCalled();
    expect((await svc.adminGetWorker(workerId)).applicationStatus).toBe('REJECTED');
    expect((await svc.getMine('worker-user')).applicationStatus).toBe('REJECTED');
  });

  it('makes identical rejection retries harmless and rejects a changed reason', async () => {
    const { svc, workers, outbox } = make();
    await svc.rejectWorker(workerId, dto, ops);
    await svc.rejectWorker(workerId, dto, ops);
    expect(workers.recordApplicationDecision).toHaveBeenCalledTimes(1);
    expect(outbox.notify).toHaveBeenCalledTimes(1);
    await expect(
      svc.rejectWorker(workerId, { reason: 'A changed explanation' }, ops),
    ).rejects.toMatchObject({ code: 'APPLICATION_ALREADY_REJECTED', status: 409 });
  });

  it('allows only Super Admin reconsideration and restores the derived state without checks', async () => {
    const { svc, workers } = make();
    await svc.rejectWorker(workerId, dto, ops);
    expect(
      await svc.reconsiderWorker(workerId, { reason: 'New information provided' }, admin),
    ).toEqual({ workerId, applicationStatus: 'SUBMITTED', applicationRejection: null });
    expect(workers.recordApplicationDecision).toHaveBeenLastCalledWith(
      workerId,
      expect.objectContaining({
        action: 'RECONSIDER',
        previousStatus: 'REJECTED',
        newStatus: 'SUBMITTED',
      }),
      expect.anything(),
    );
  });

  it.each(['reject', 'reconsider'] as const)(
    'enforces %s permission in the service layer',
    async (action) => {
      const { svc, workers } = make();
      const method = action === 'reject' ? 'rejectWorker' : 'reconsiderWorker';
      await expect(svc[method](workerId, dto, { ...ops, permissions: [] })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
      expect(workers.recordApplicationDecision).not.toHaveBeenCalled();
    },
  );

  it('refuses reconsideration by a non-Super-Admin even with the permission', async () => {
    const { svc } = make();
    await expect(
      svc.reconsiderWorker(workerId, dto, {
        ...ops,
        permissions: [PermissionCode.WORKER_RECONSIDER],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('keeps KYC decision permissions separate from Operations Admin application rejection', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.OPERATIONS_ADMIN).toContain(PermissionCode.WORKER_REJECT);
    expect(DEFAULT_ROLE_PERMISSIONS.OPERATIONS_ADMIN).not.toContain(
      PermissionCode.VERIFICATION_DECIDE,
    );
    expect(SUPER_ADMIN_ONLY_PERMISSION_CODES).toContain(PermissionCode.WORKER_RECONSIDER);
  });

  it.each(['signedOffAt', 'activatedAt'] as const)('refuses rejection after %s', async (key) => {
    const { svc, facts } = make();
    facts[key] = new Date();
    await expect(svc.rejectWorker(workerId, dto, ops)).rejects.toMatchObject({
      code: 'APPLICATION_NOT_PENDING',
      status: 409,
    });
  });

  it('refuses drafts and reconsideration without an application rejection', async () => {
    const { svc, facts } = make();
    facts.onboardingStatus = 'DRAFT';
    await expect(svc.rejectWorker(workerId, dto, ops)).rejects.toMatchObject({
      code: 'PROFILE_NOT_SUBMITTED',
      status: 422,
    });
    facts.onboardingStatus = 'SUBMITTED';
    await expect(svc.reconsiderWorker(workerId, dto, admin)).rejects.toMatchObject({
      code: 'APPLICATION_NOT_REJECTED',
      status: 409,
    });
  });

  it.each(['SUSPECTED_TAMPERING', 'CRIMINAL_RECORD_DISQUALIFIED'] as const)(
    'never overrides %s',
    async (rejectionCode) => {
      const { svc, facts, workers } = make([{ status: 'REJECTED', rejectionCode } as CheckRecord]);
      facts.applicationRejection = {
        rejectedAt: new Date(),
        reason: 'Earlier application rejection',
      };
      await expect(svc.reconsiderWorker(workerId, dto, admin)).rejects.toMatchObject({
        code: 'CHECK_DISQUALIFIED',
        status: 422,
      });
      expect(workers.recordApplicationDecision).not.toHaveBeenCalled();
    },
  );

  it('keeps a non-terminal rejected check ACTION_REQUIRED after reconsideration', async () => {
    const { svc } = make([
      {
        id: 'check',
        checkType: 'IDENTITY',
        status: 'REJECTED',
        rejectionCode: 'BLURRY_IMAGE',
        recheckAt: null,
      } as CheckRecord,
    ]);
    await svc.rejectWorker(workerId, dto, ops);
    expect((await svc.reconsiderWorker(workerId, dto, admin)).applicationStatus).toBe(
      'ACTION_REQUIRED',
    );
  });

  it('blocks worker submission, sign-off and activation while application-rejected', async () => {
    const { svc } = make();
    await svc.rejectWorker(workerId, dto, ops);
    await expect(svc.submitCheck('worker-user', 'IDENTITY')).rejects.toMatchObject({
      code: 'APPLICATION_REJECTED',
    });
    await expect(svc.signOff(workerId, {}, admin)).rejects.toMatchObject({
      code: 'APPLICATION_REJECTED',
    });
    await expect(svc.activate(workerId, admin)).rejects.toMatchObject({
      code: 'APPLICATION_REJECTED',
    });
  });

  it('validates and trims application decision reasons', async () => {
    for (const reason of [undefined, '', '   ', 'x'.repeat(1001)]) {
      expect(
        await validate(plainToInstance(WorkerApplicationDecisionDto, { reason })),
      ).not.toHaveLength(0);
    }
    const valid = plainToInstance(WorkerApplicationDecisionDto, { reason: '  Reason  ' });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.reason).toBe('Reason');
  });

  it('never advertises job eligibility for an application-rejected worker with approved checks', async () => {
    const { svc } = make([
      { id: 'check', checkType: 'IDENTITY', status: 'APPROVED', recheckAt: null } as CheckRecord,
    ]);
    await svc.rejectWorker(workerId, dto, ops);
    const workers = {
      getMyProfile: jest.fn().mockResolvedValue({
        missingForSubmission: [],
        onboardingStatus: 'SUBMITTED',
        hasProfilePhoto: false,
      }),
    };
    const controller = new WorkerOnboardingController(
      workers as unknown as ConstructorParameters<typeof WorkerOnboardingController>[0],
      svc,
    );
    const result = await controller.get({ userId: 'worker-user' } as AuthenticatedUser);
    expect(result.verificationLevel).toBe('VERIFIED');
    expect(result.canReceiveJobs).toBe(false);
  });
});
