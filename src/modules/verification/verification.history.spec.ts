import 'reflect-metadata';
import { HttpStatus, ValidationPipe } from '@nestjs/common';
import { VerificationHistoryQuery } from './dto/verification.dto';
import { VerificationService } from './verification.service';

describe('Verification History (unit)', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });

  it('validates VerificationHistoryQuery parameters', async () => {
    const valid = await pipe.transform(
      {
        page: '2',
        limit: '10',
        search: '  SEVA000001  ',
        status: 'APPROVED',
        from: '2026-12-01',
        to: '2026-12-02',
      },
      { type: 'query', metatype: VerificationHistoryQuery },
    );
    expect(valid).toMatchObject({
      page: 2,
      limit: 10,
      search: 'SEVA000001',
      status: 'APPROVED',
      from: '2026-12-01',
      to: '2026-12-02',
    });

    await expect(
      pipe.transform(
        { status: 'SUBMITTED' },
        { type: 'query', metatype: VerificationHistoryQuery },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform({ from: '12-01-2026' }, { type: 'query', metatype: VerificationHistoryQuery }),
    ).rejects.toThrow();
  });

  it('rejects impossible calendar dates and inverted date ranges with 400', async () => {
    const repo = { listHistory: jest.fn() };
    const service = new VerificationService(
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.history({ page: 1, limit: 20, from: '2026-02-30' })).rejects.toMatchObject(
      { status: HttpStatus.BAD_REQUEST },
    );

    await expect(
      service.history({ page: 1, limit: 20, from: '2026-12-10', to: '2026-12-01' }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

    expect(repo.listHistory).not.toHaveBeenCalled();
  });

  it('passes India-calendar bounds, filters, and computes totalPages', async () => {
    const now = new Date('2026-12-02T10:30:00.000Z');
    const repo = {
      listHistory: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'evt-1',
            workerId: 'w-1',
            workerName: 'Worker A',
            applicationReference: 'SEVA00000001',
            checkId: 'chk-1',
            checkType: 'IDENTITY',
            action: 'verification.approve',
            actorId: 'adm-1',
            actorName: 'Executive 1',
            actorRole: 'VERIFICATION_EXECUTIVE',
            previousStatus: 'IN_REVIEW',
            newStatus: 'APPROVED',
            remarks: 'Looks good',
            timestamp: now,
          },
        ],
        total: 25,
      }),
    };
    const service = new VerificationService(
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const res = await service.history({
      page: 2,
      limit: 10,
      search: 'Worker A',
      status: 'APPROVED',
      from: '2026-12-01',
      to: '2026-12-02',
    });

    expect(repo.listHistory).toHaveBeenCalledWith(
      {
        search: 'Worker A',
        status: 'APPROVED',
        from: new Date('2026-12-01T00:00:00+05:30'),
        to: new Date('2026-12-03T00:00:00+05:30'),
      },
      10,
      10,
    );
    expect(res.data).toHaveLength(1);
    expect(res.meta).toEqual({
      page: 2,
      limit: 10,
      total: 25,
      totalPages: 3,
    });
  });
});
