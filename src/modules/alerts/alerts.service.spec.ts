import { jest } from '@jest/globals';
import type { AuditService } from '../../common/audit/audit.service';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { UsersService } from '../users/users.service';
import { AlertsService } from './alerts.service';

describe('AlertsService.acknowledge audit behavior (OBS-002)', () => {
  function setup(updateCount: number, status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED') {
    const alertRow = {
      id: 'alert-1',
      dedupeKey: 'test:1',
      type: 'TEST',
      severity: 'WARNING',
      title: 'Test Alert',
      entityType: null,
      entityId: null,
      requiredPermission: null,
      occurrences: 1,
      status,
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
      acknowledgedAt: null,
      resolvedAt: null,
      resolutionNote: null,
    };
    const tx = {
      adminAlert: {
        findFirst: jest.fn<() => Promise<typeof alertRow>>().mockResolvedValue(alertRow),
        updateMany: jest.fn<() => Promise<{ count: number }>>().mockResolvedValue({
          count: updateCount,
        }),
      },
    };
    const prisma = {
      $transaction: jest
        .fn<(fn: (t: typeof tx) => Promise<void>) => Promise<void>>()
        .mockImplementation((fn) => fn(tx)),
      adminAlert: {
        findUniqueOrThrow: jest.fn<() => Promise<typeof alertRow>>().mockResolvedValue(alertRow),
      },
    };
    const audit = {
      record: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    const users = {
      getAccess: jest.fn<() => Promise<{ permissions: string[] }>>().mockResolvedValue({
        permissions: ['alert.manage'],
      }),
    };
    const service = new AlertsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      users as unknown as UsersService,
    );
    return { service, audit };
  }

  it('records an audit log when an OPEN alert is acknowledged', async () => {
    const { service, audit } = setup(1, 'OPEN');
    await service.acknowledge('alert-1', { userId: 'admin-1', roles: ['SUPER_ADMIN'] });
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('does NOT record an audit log when no OPEN alert row is updated', async () => {
    const { service, audit } = setup(0, 'ACKNOWLEDGED');
    await service.acknowledge('alert-1', { userId: 'admin-1', roles: ['SUPER_ADMIN'] });
    expect(audit.record).not.toHaveBeenCalled();
  });
});
