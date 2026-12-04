import 'reflect-metadata';
import { HttpStatus, ValidationPipe } from '@nestjs/common';
import { PreviousEmployerDto, WorkerReferenceDto } from './dto/workers.dto';
import { WorkersService } from './workers.service';
import { VerificationService } from '../verification/verification.service';
import { CreateReportDto } from '../safety/safety.dto';
import { WorkArrangementDto } from '../availability/dto/availability.dto';
import { InterviewService } from '../booking/interview.service';

describe('Worker Bug Sheet Fixes (unit)', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });

  it('BUG-029: rejects numeric digits in PreviousEmployerDto and WorkerReferenceDto names', async () => {
    await expect(
      pipe.transform(
        { name: '12345', mobile: '9876543211' },
        { type: 'body', metatype: PreviousEmployerDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { name: 'Boss 99', mobile: '9876543211' },
        { type: 'body', metatype: WorkerReferenceDto },
      ),
    ).rejects.toThrow();

    const valid = await pipe.transform(
      { name: "Mr. O'Connor-Rao", mobile: '9876543211' },
      { type: 'body', metatype: PreviousEmployerDto },
    );
    expect(valid.name).toBe("Mr. O'Connor-Rao");
  });

  it('BUG-006 / BUG-007 / BUG-64: rejects emergencyContact or previousEmployer mobile matching primary mobile', async () => {
    const repo = {
      findByUserId: jest.fn().mockResolvedValue({
        id: 'w-1',
        userId: 'u-1',
        onboardingStatus: 'SUBMITTED',
        applicationReference: 'SEVA00000001',
        applicationRejection: null,
        signedOffAt: null,
        activatedAt: null,
      }),
      lock: jest.fn().mockResolvedValue(true),
      findById: jest.fn().mockResolvedValue({
        id: 'w-1',
        userId: 'u-1',
        updatedAt: new Date(),
        categoryIds: [],
      }),
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    };
    const users = {
      findById: jest.fn().mockResolvedValue({ id: 'u-1', mobile: '+919876543210' }),
    };
    const service = new WorkersService(
      repo as never,
      {} as never,
      users as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.updateMyProfile('u-1', {
        emergencyContact: { name: 'Lakshmi Devi', mobile: '+919876543210' },
      }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

    await expect(
      service.updateMyProfile('u-1', {
        previousEmployer: { name: 'Mr. Sharma', mobile: '+919876543210' },
      }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
  });

  it('BUG-50 / BUG-65: allows PREVIOUS_EMPLOYMENT submit when an uploaded document exists without previousEmployer text', async () => {
    const repo = {
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
      ensureCheck: jest.fn().mockResolvedValue({ id: 'chk-1' }),
      lockCheck: jest.fn().mockResolvedValue({
        id: 'chk-1',
        workerId: 'w-1',
        checkType: 'PREVIOUS_EMPLOYMENT',
        status: 'NOT_SUBMITTED',
        rejectionCode: null,
        recheckAt: null,
      }),
      countUploadedOpenDocuments: jest.fn().mockResolvedValue(1),
      stampSubmitted: jest.fn().mockResolvedValue(undefined),
      updateCheck: jest.fn().mockResolvedValue(undefined),
      addEvent: jest.fn().mockResolvedValue(undefined),
    };
    const workers = {
      requireRefByUserId: jest.fn().mockResolvedValue({
        workerId: 'w-1',
        userId: 'u-1',
        onboardingStatus: 'SUBMITTED',
        applicationRejection: null,
      }),
      getVerificationEvidence: jest.fn().mockResolvedValue({
        hasEmergencyContact: true,
        hasPreviousEmployer: false,
      }),
    };
    const service = new VerificationService(
      repo as never,
      workers as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      { notify: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    jest
      .spyOn(service as unknown as { workerView: () => Promise<unknown> }, 'workerView')
      .mockResolvedValue({});

    await service.submitCheck('u-1', 'PREVIOUS_EMPLOYMENT', {});
    expect(repo.updateCheck).toHaveBeenCalledWith(
      'chk-1',
      expect.objectContaining({ status: 'SUBMITTED' }),
      expect.anything(),
    );

    repo.countUploadedOpenDocuments.mockResolvedValueOnce(0);
    await expect(service.submitCheck('u-1', 'PREVIOUS_EMPLOYMENT', {})).rejects.toMatchObject({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
  });

  it('BUG-58: enforces 600-character max length on CreateReportDto.note', async () => {
    const ok = await pipe.transform(
      { reasonCode: 'HARASSMENT', note: 'a'.repeat(600) },
      { type: 'body', metatype: CreateReportDto },
    );
    expect(ok.note).toHaveLength(600);

    await expect(
      pipe.transform(
        { reasonCode: 'HARASSMENT', note: 'a'.repeat(601) },
        { type: 'body', metatype: CreateReportDto },
      ),
    ).rejects.toThrow();
  });

  it('BUG-37: validates WorkArrangementDto.chargePeriod', async () => {
    const valid = await pipe.transform(
      { engagementPreference: 'MONTHLY', expectedSalary: 60000, chargePeriod: 'MONTHLY' },
      { type: 'body', metatype: WorkArrangementDto },
    );
    expect(valid.chargePeriod).toBe('MONTHLY');

    await expect(
      pipe.transform(
        { engagementPreference: 'MONTHLY', expectedSalary: 60000, chargePeriod: 'WEEKLY' },
        { type: 'body', metatype: WorkArrangementDto },
      ),
    ).rejects.toThrow();
  });

  it('BUG-63: InterviewService rejects overlapping confirmed interviews with 409 INTERVIEW_CONFLICT', async () => {
    const preferredAt = new Date('2026-12-10T10:00:00.000Z');
    const session = {
      id: 'int-1',
      bookingId: 'bkg-1',
      type: 'INTERVIEW',
      status: 'REQUESTED',
      preferredAt,
    };
    const booking = {
      id: 'bkg-1',
      workerId: 'w-1',
      customerUserId: 'c-1',
      status: 'MATCHED',
      workerRespondedAt: null,
    };
    const repo = {
      findById: jest.fn().mockResolvedValue(session),
      update: jest.fn().mockResolvedValue({ ...session, status: 'CONFIRMED' }),
      lockWorkerInterviews: jest.fn().mockResolvedValue(undefined),
      hasConfirmedOverlap: jest.fn().mockResolvedValue(true),
    };
    const bookingRepo = {
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
      lock: jest.fn().mockResolvedValue(booking),
    };
    const service = new InterviewService(
      bookingRepo as never,
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.accept('int-1', { kind: 'WORKER', userId: 'u-w1', workerId: 'w-1' } as never),
    ).rejects.toMatchObject({ status: HttpStatus.CONFLICT, code: 'INTERVIEW_CONFLICT' });
  });
});
