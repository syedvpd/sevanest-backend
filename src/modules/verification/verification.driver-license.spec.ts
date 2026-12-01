import type { AuditService } from '../../common/audit/audit.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { MalwareScanner } from '../../integrations/malware/malware-scanner';
import type { StorageProvider } from '../../integrations/storage/storage-provider.interface';
import type { OutboxService } from '../../common/outbox/outbox.service';
import type { AlertsService } from '../alerts/alerts.service';
import type { UsersService } from '../users/users.service';
import type { WorkersService } from '../workers/workers.service';
import type { VerificationRepository } from './verification.repository';
import { VerificationService } from './verification.service';

describe('BUG-IOS-WA-010: Driver Driving Licence compulsory vs Skill Certificate optional', () => {
  const makeService = (categoryCodes: string[]) => {
    const repo = {
      getRequirements: jest.fn().mockResolvedValue(['IDENTITY']),
      listChecks: jest.fn().mockResolvedValue([]),
      listDocuments: jest.fn().mockResolvedValue([]),
    } as unknown as VerificationRepository;

    const workers = {
      requireRefByUserId: jest.fn().mockResolvedValue({
        workerId: 'worker-1',
        userId: 'user-1',
        onboardingStatus: 'SUBMITTED',
        applicationReference: 'SEVA00000001',
        signedOffAt: null,
        activatedAt: null,
      }),
      requireRefById: jest.fn().mockResolvedValue({
        workerId: 'worker-1',
        userId: 'user-1',
        onboardingStatus: 'SUBMITTED',
        applicationReference: 'SEVA00000001',
        signedOffAt: null,
        activatedAt: null,
      }),
      hasCategoryCode: jest
        .fn()
        .mockImplementation((_id: string, code: string) =>
          Promise.resolve(categoryCodes.includes(code)),
        ),
    } as unknown as WorkersService;

    return new VerificationService(
      repo,
      workers,
      {} as AuditService,
      {} as AppConfigService,
      {} as OutboxService,
      {} as AlertsService,
      {} as UsersService,
      {} as StorageProvider,
      {} as MalwareScanner,
    );
  };

  it('marks LICENSE required for DRIVER only and SKILL_CERTIFICATE optional', async () => {
    const svc = makeService(['DRIVER']);
    const view = await svc.getMine('user-1');
    expect(view.requiredChecks).toContain('LICENSE');
    expect(view.requiredChecks).not.toContain('SKILL_CERTIFICATE');
    expect(view.checks.find((c) => c.checkType === 'LICENSE')?.required).toBe(true);
    expect(view.checks.find((c) => c.checkType === 'SKILL_CERTIFICATE')?.required).toBe(false);
  });

  it('does not require LICENSE for BABYSITTER only', async () => {
    const svc = makeService(['BABYSITTER']);
    const view = await svc.getMine('user-1');
    expect(view.requiredChecks).not.toContain('LICENSE');
    expect(view.checks.find((c) => c.checkType === 'LICENSE')?.required).toBe(false);
    expect(view.checks.find((c) => c.checkType === 'SKILL_CERTIFICATE')?.required).toBe(false);
  });

  it('supports DRIVER + BABYSITTER with LICENSE required and SKILL_CERTIFICATE optional', async () => {
    const svc = makeService(['DRIVER', 'BABYSITTER']);
    const view = await svc.getMine('user-1');
    expect(view.requiredChecks).toContain('LICENSE');
    expect(view.checks.find((c) => c.checkType === 'LICENSE')?.required).toBe(true);
    expect(view.checks.find((c) => c.checkType === 'SKILL_CERTIFICATE')?.required).toBe(false);
  });
});
