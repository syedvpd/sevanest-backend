import { HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SafetyService } from './safety.service';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { AuditService } from '../../common/audit/audit.service';
import type { AlertsService } from '../alerts/alerts.service';
import type { BookingService } from '../booking/booking.service';
import type { WorkersService } from '../workers/workers.service';
import type { UsersService } from '../users/users.service';
import { CreateTicketDto } from '../support/dto/support.dto';
import { SupportService } from '../support/support.service';
import type { SupportRepository } from '../support/support.repository';

describe('Safety & Support iOS Bugs (BUG-014, 016, 028, 029)', () => {
  describe('BUG-028 & BUG-029: SafetyService.report for WORKER', () => {
    let safety: SafetyService;
    let txMock: {
      safetyReport: { create: jest.Mock };
      $queryRaw: jest.Mock;
    };

    beforeEach(() => {
      txMock = {
        safetyReport: {
          create: jest.fn().mockResolvedValue({
            id: 'report-1',
            reasonCode: 'SAFETY_CONCERN',
            createdAt: new Date(),
          }),
        },
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'block-1' }]),
      };
      const prisma = {
        $transaction: jest
          .fn()
          .mockImplementation((fn: (tx: unknown) => Promise<unknown>) => fn(txMock)),
      } as unknown as PrismaService;
      const bookings = {
        getSummary: jest.fn().mockResolvedValue({
          id: 'booking-1',
          customerUserId: 'cust-1',
          workerId: 'worker-1',
        }),
      } as unknown as BookingService;
      const workers = {
        findRefByUserId: jest.fn().mockResolvedValue({ workerId: 'worker-1', userId: 'user-w1' }),
        workerIdsByUserIds: jest.fn().mockResolvedValue(new Map([['user-w1', 'worker-1']])),
      } as unknown as WorkersService;

      safety = new SafetyService(
        prisma,
        { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
        { raise: jest.fn().mockResolvedValue(undefined) } as unknown as AlertsService,
        bookings,
        workers,
        {} as UsersService,
      );
    });

    it('rejects missing bookingId or empty/whitespace note for WORKER', async () => {
      await expect(
        safety.report(
          { userId: 'user-w1', kind: 'WORKER' },
          { reasonCode: 'HARASSMENT', note: '   ' },
        ),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(txMock.safetyReport.create).not.toHaveBeenCalled();
    });

    it('does NOT block customer when alsoBlock is omitted or false', async () => {
      await safety.report(
        { userId: 'user-w1', kind: 'WORKER' },
        { bookingId: 'booking-1', reasonCode: 'HARASSMENT', note: 'Verbal abuse during visit' },
      );
      expect(txMock.safetyReport.create).toHaveBeenCalledTimes(1);
      expect(txMock.$queryRaw).not.toHaveBeenCalled();

      await safety.report(
        { userId: 'user-w1', kind: 'WORKER' },
        {
          bookingId: 'booking-1',
          reasonCode: 'HARASSMENT',
          note: 'Verbal abuse during visit',
          alsoBlock: false,
        },
      );
      expect(txMock.$queryRaw).not.toHaveBeenCalled();
    });

    it('blocks customer only when alsoBlock is explicitly true', async () => {
      await safety.report(
        { userId: 'user-w1', kind: 'WORKER' },
        {
          bookingId: 'booking-1',
          reasonCode: 'SAFETY_CONCERN',
          note: 'Unsafe behavior',
          alsoBlock: true,
        },
      );
      expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
    });
  });

  describe('BUG-014 & BUG-016: Support categories visibility and empty optional fields', () => {
    it('hides WORKER_CONDUCT from WORKER while keeping it for CUSTOMER', async () => {
      const repo = {
        listCategories: jest.fn().mockResolvedValue([
          { id: '1', code: 'BOOKING_ISSUE', name: 'Booking issue', isEnabled: true },
          { id: '2', code: 'WORKER_CONDUCT', name: 'Worker conduct', isEnabled: true },
          { id: '3', code: 'SAFETY_ISSUE', name: 'Report a Safety Issue', isEnabled: true },
        ]),
      } as unknown as SupportRepository;

      const support = new SupportService(
        repo,
        {} as BookingService,
        {} as WorkersService,
        {} as UsersService,
        {} as AuditService,
        {} as never,
        {} as AlertsService,
        {} as never,
      );

      const workerCats = await support.listCategories('WORKER');
      expect(workerCats.map((c) => c.code)).toEqual(['BOOKING_ISSUE', 'SAFETY_ISSUE']);

      const customerCats = await support.listCategories('CUSTOMER');
      expect(customerCats.map((c) => c.code)).toEqual([
        'BOOKING_ISSUE',
        'WORKER_CONDUCT',
        'SAFETY_ISSUE',
      ]);
    });

    it('transforms empty bookingId string to undefined on CreateTicketDto', async () => {
      const dto = plainToInstance(CreateTicketDto, {
        categoryId: '11111111-1111-4111-8111-111111111111',
        description: 'Need help updating my registered phone number',
        bookingId: '',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.bookingId).toBeUndefined();
    });
  });
});
