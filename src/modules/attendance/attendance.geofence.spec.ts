import { HttpStatus } from '@nestjs/common';
import { AttendanceErrorCode, AttendanceService } from './attendance.service';
import { ErrorCode } from '../../common/errors/error-codes';
import type { AttendanceRepository } from './attendance.repository';
import type { BookingService } from '../booking/booking.service';
import type { AuditService } from '../../common/audit/audit.service';
import type { DomainException } from '../../common/errors/domain.exception';

describe('AttendanceService.workerCheck — GPS geofence (TC_ATT_008)', () => {
  const SERVICE_LAT = 17.4486;
  const SERVICE_LNG = 78.3908;

  function makeService(coords: { latitude: number; longitude: number } | null) {
    const now = new Date('2026-12-28T05:00:00.000Z');
    const createdRow = {
      id: 'att-1',
      bookingId: 'bk-1',
      workerId: 'w-1',
      date: '2026-01-01',
      status: 'PRESENT',
      checkInAt: now,
      checkOutAt: null,
      note: null,
      recordedByUserId: 'u-1',
      recordedByKind: 'WORKER',
      correctionReason: null,
      createdAt: now,
      updatedAt: now,
      events: [],
    };
    const repo = {
      findForDay: jest.fn().mockResolvedValue(null),
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
      create: jest.fn().mockResolvedValue(createdRow),
      addEvent: jest.fn().mockResolvedValue(undefined),
      lock: jest.fn().mockResolvedValue(createdRow),
      stamp: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn().mockResolvedValue(createdRow),
    };
    const bookings = {
      getSummary: jest.fn().mockResolvedValue({
        id: 'bk-1',
        workerId: 'w-1',
        customerUserId: 'c-1',
        status: 'ACTIVE',
        startDate: '2026-01-01',
        endDate: null,
      }),
      getServiceCoordinates: jest.fn().mockResolvedValue(coords),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new AttendanceService(
      repo as unknown as AttendanceRepository,
      bookings as unknown as BookingService,
      audit as unknown as AuditService,
    );
    return { service, repo, bookings };
  }

  it('rejects unpaired latitude/longitude with 400 VALIDATION_FAILED', async () => {
    const { service, repo } = makeService({ latitude: SERVICE_LAT, longitude: SERVICE_LNG });

    await expect(
      service.workerCheck('u-1', 'w-1', 'bk-1', 'IN', { latitude: SERVICE_LAT }),
    ).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    } as Partial<DomainException>);

    expect(repo.create).not.toHaveBeenCalled();
  });

  it('rejects check-in more than 150 m from the service address with 422 GEOFENCE_VIOLATION', async () => {
    const { service, repo } = makeService({ latitude: SERVICE_LAT, longitude: SERVICE_LNG });

    // ~1.1 km north of the service address
    await expect(
      service.workerCheck('u-1', 'w-1', 'bk-1', 'IN', {
        latitude: SERVICE_LAT + 0.01,
        longitude: SERVICE_LNG,
      }),
    ).rejects.toMatchObject({
      code: AttendanceErrorCode.GEOFENCE_VIOLATION,
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    } as Partial<DomainException>);

    expect(repo.create).not.toHaveBeenCalled();
  });

  it('allows check-in within 150 m of the service address', async () => {
    const { service, repo } = makeService({ latitude: SERVICE_LAT, longitude: SERVICE_LNG });

    // ~55 m north of the service address
    const res = await service.workerCheck('u-1', 'w-1', 'bk-1', 'IN', {
      latitude: SERVICE_LAT + 0.0005,
      longitude: SERVICE_LNG,
    });

    expect(res.id).toBe('att-1');
    expect(repo.create).toHaveBeenCalledTimes(1);
  });

  it('allows bodyless check-in for backward compatibility', async () => {
    const { service, repo, bookings } = makeService({
      latitude: SERVICE_LAT,
      longitude: SERVICE_LNG,
    });

    const res = await service.workerCheck('u-1', 'w-1', 'bk-1', 'IN');

    expect(res.id).toBe('att-1');
    expect(bookings.getServiceCoordinates).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledTimes(1);
  });
});
