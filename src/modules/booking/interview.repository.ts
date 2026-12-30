import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { InterviewStatusValue, InterviewTypeValue } from './dto/interview.dto';

type Db = Prisma.TransactionClient | PrismaService;

export const OPEN_STATUSES: InterviewStatusValue[] = [
  'REQUESTED',
  'CONFIRMED',
  'RESCHEDULE_PROPOSED',
];

export interface InterviewRecord {
  id: string;
  bookingId: string;
  type: InterviewTypeValue;
  status: InterviewStatusValue;
  requestedByKind: string;
  requestedByUserId: string | null;
  preferredAt: Date;
  scheduledAt: Date | null;
  proposedAt: Date | null;
  proposedByKind: string | null;
  note: string | null;
  declineReason: string | null;
  cancelReason: string | null;
  outcomeNote: string | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InterviewChange = Partial<
  Pick<
    InterviewRecord,
    | 'type'
    | 'status'
    | 'preferredAt'
    | 'scheduledAt'
    | 'proposedAt'
    | 'proposedByKind'
    | 'note'
    | 'declineReason'
    | 'cancelReason'
    | 'outcomeNote'
    | 'completedAt'
    | 'cancelledAt'
  >
>;

/** The only place that touches `interview_trials`. Booking-level rules (state moves, locks) stay in the booking services. */
@Injectable()
export class InterviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, db: Db = this.prisma): Promise<InterviewRecord | null> {
    return db.interviewTrial.findUnique({ where: { id } });
  }

  /** The open session of a booking (at most one: partial unique index). */
  findOpen(bookingId: string, db: Db = this.prisma): Promise<InterviewRecord | null> {
    return db.interviewTrial.findFirst({
      where: { bookingId, status: { in: OPEN_STATUSES } },
    });
  }

  async findOpenByBookingIds(
    bookingIds: string[],
    db: Db = this.prisma,
  ): Promise<Map<string, InterviewRecord>> {
    if (bookingIds.length === 0) return new Map();
    const rows = await db.interviewTrial.findMany({
      where: { bookingId: { in: bookingIds }, status: { in: OPEN_STATUSES } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const out = new Map<string, InterviewRecord>();
    for (const row of rows) {
      if (!out.has(row.bookingId)) out.set(row.bookingId, row);
    }
    return out;
  }

  async hasConfirmedSlotConflict(
    workerId: string,
    preferredAt: Date,
    slotMinutes: number,
    excludeInterviewId?: string,
    db: Db = this.prisma,
  ): Promise<boolean> {
    const ms = slotMinutes * 60_000;
    const conflict = await db.interviewTrial.findFirst({
      where: {
        status: 'CONFIRMED',
        ...(excludeInterviewId ? { id: { not: excludeInterviewId } } : {}),
        booking: { workerId },
        scheduledAt: {
          gt: new Date(preferredAt.getTime() - ms),
          lt: new Date(preferredAt.getTime() + ms),
        },
      },
      select: { id: true },
    });
    return conflict !== null;
  }

  async listForBooking(bookingId: string): Promise<InterviewRecord[]> {
    return await this.prisma.interviewTrial.findMany({
      where: { bookingId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  }

  async listForWorker(
    workerId: string,
    filter: { status?: InterviewStatusValue; type?: InterviewTypeValue },
    skip: number,
    take: number,
  ): Promise<{ items: InterviewRecord[]; total: number }> {
    const where: Prisma.InterviewTrialWhereInput = {
      booking: { workerId },
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.type ? { type: filter.type } : {}),
    };
    return this.page(where, skip, take);
  }

  async listForCustomer(
    customerUserId: string,
    filter: {
      status?: InterviewStatusValue;
      type?: InterviewTypeValue;
      scope?: 'upcoming' | 'past';
    },
    skip: number,
    take: number,
  ): Promise<{ items: InterviewRecord[]; total: number }> {
    const where: Prisma.InterviewTrialWhereInput = {
      booking: { customerUserId },
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.scope === 'upcoming' ? { status: { in: OPEN_STATUSES } } : {}),
      ...(filter.scope === 'past' ? { status: { notIn: OPEN_STATUSES } } : {}),
    };
    // Upcoming: agreed times first (soonest), then requests still waiting by the time asked for.
    const orderBy: Prisma.InterviewTrialOrderByWithRelationInput[] | undefined =
      filter.scope === 'upcoming'
        ? [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { preferredAt: 'asc' }, { id: 'asc' }]
        : undefined;
    return this.page(where, skip, take, orderBy);
  }

  /** All of the customer's sessions split into open (upcoming) and closed (past), whatever the page or filter. */
  async countsForCustomer(
    customerUserId: string,
  ): Promise<{ upcoming: number; past: number; total: number }> {
    const booking = { customerUserId };
    const [upcoming, total] = await Promise.all([
      this.prisma.interviewTrial.count({ where: { booking, status: { in: OPEN_STATUSES } } }),
      this.prisma.interviewTrial.count({ where: { booking } }),
    ]);
    return { upcoming, past: total - upcoming, total };
  }

  /** The customer's next agreed interview or trial that has not happened yet. */
  async nextConfirmedForCustomer(
    customerUserId: string,
    now: Date,
  ): Promise<InterviewRecord | null> {
    return this.prisma.interviewTrial.findFirst({
      where: { booking: { customerUserId }, status: 'CONFIRMED', scheduledAt: { gte: now } },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    });
  }

  async listAdmin(
    filter: { status?: InterviewStatusValue; type?: InterviewTypeValue; bookingId?: string },
    skip: number,
    take: number,
  ): Promise<{ items: InterviewRecord[]; total: number }> {
    const where: Prisma.InterviewTrialWhereInput = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.bookingId ? { bookingId: filter.bookingId } : {}),
    };
    return this.page(where, skip, take);
  }

  private async page(
    where: Prisma.InterviewTrialWhereInput,
    skip: number,
    take: number,
    orderBy: Prisma.InterviewTrialOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ],
  ): Promise<{ items: InterviewRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      this.prisma.interviewTrial.findMany({
        where,
        orderBy,
        skip,
        take,
      }),
      this.prisma.interviewTrial.count({ where }),
    ]);
    return { items: items, total };
  }

  async create(
    data: {
      bookingId: string;
      type: InterviewTypeValue;
      status: InterviewStatusValue;
      requestedByKind: string;
      requestedByUserId: string | null;
      preferredAt: Date;
      scheduledAt?: Date | null;
      note?: string | null;
    },
    tx: Prisma.TransactionClient,
  ): Promise<InterviewRecord> {
    return tx.interviewTrial.create({ data });
  }

  async update(
    id: string,
    change: InterviewChange,
    tx: Prisma.TransactionClient,
  ): Promise<InterviewRecord> {
    return tx.interviewTrial.update({ where: { id }, data: change });
  }

  /**
   * The booking-level `schedule` action (kept for staff and older clients) still produces a real session: it confirms the open request if
   * there is one, otherwise it records a new CONFIRMED session, so the entity always matches the booking.
   */
  async confirmLegacy(
    bookingId: string,
    input: { type: InterviewTypeValue; at: Date; kind: string; userId: string | null },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const open = await this.findOpen(bookingId, tx);
    if (open) {
      await tx.interviewTrial.update({
        where: { id: open.id },
        data: {
          type: input.type,
          status: 'CONFIRMED',
          scheduledAt: input.at,
          proposedAt: null,
          proposedByKind: null,
        },
      });
      return;
    }
    await tx.interviewTrial.create({
      data: {
        bookingId,
        type: input.type,
        status: 'CONFIRMED',
        requestedByKind: input.kind,
        requestedByUserId: input.userId,
        preferredAt: input.at,
        scheduledAt: input.at,
      },
    });
  }

  /** The booking-level `interview-complete` action completes the open session. */
  async completeLegacy(
    bookingId: string,
    outcomeNote: string | undefined,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.interviewTrial.updateMany({
      where: { bookingId, status: { in: OPEN_STATUSES } },
      data: {
        status: 'COMPLETED',
        outcomeNote: outcomeNote ?? null,
        completedAt: new Date(),
        proposedAt: null,
        proposedByKind: null,
      },
    });
  }

  /** The booking-level slot proposal (worker) is mirrored on the open session. */
  async mirrorProposal(
    bookingId: string,
    proposal: { at: Date; by: string } | null,
    acceptedAt: Date | null,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const open = await this.findOpen(bookingId, tx);
    if (!open) return;
    await tx.interviewTrial.update({
      where: { id: open.id },
      data: proposal
        ? { status: 'RESCHEDULE_PROPOSED', proposedAt: proposal.at, proposedByKind: proposal.by }
        : {
            status: 'CONFIRMED',
            proposedAt: null,
            proposedByKind: null,
            ...(acceptedAt ? { scheduledAt: acceptedAt } : {}),
          },
    });
  }

  /** Closes the open session of a booking because the booking itself was cancelled, declined or re-opened. */
  async cancelOpen(bookingId: string, reason: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.interviewTrial.updateMany({
      where: { bookingId, status: { in: OPEN_STATUSES } },
      data: {
        status: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        proposedAt: null,
        proposedByKind: null,
      },
    });
  }

  /** Serialises concurrent interview confirmations for the same worker without locking worker_profiles. */
  async lockWorkerInterviews(workerId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`worker-interviews:${workerId}`}, 0))`;
  }

  /** True when another CONFIRMED interview/trial for this worker overlaps `[at, at + durationMinutes)`. */
  async hasConfirmedOverlap(
    workerId: string,
    excludeInterviewId: string,
    at: Date,
    durationMinutes: number,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const windowMs = durationMinutes * 60_000;
    const conflict = await tx.interviewTrial.findFirst({
      where: {
        id: { not: excludeInterviewId },
        status: 'CONFIRMED',
        scheduledAt: {
          gt: new Date(at.getTime() - windowMs),
          lt: new Date(at.getTime() + windowMs),
        },
        booking: { workerId },
      },
      select: { id: true },
    });
    return conflict !== null;
  }
}
