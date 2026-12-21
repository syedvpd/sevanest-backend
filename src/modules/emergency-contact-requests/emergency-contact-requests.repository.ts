import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { EmergencyContactUpdateRequestStatus, Prisma } from '../../generated/prisma/client';

type Db = PrismaService | Prisma.TransactionClient;

const OPEN_STATUSES: EmergencyContactUpdateRequestStatus[] = ['SUBMITTED', 'IN_REVIEW'];

const REQUEST_INCLUDE = {
  worker: {
    select: {
      id: true,
      userId: true,
      name: true,
      applicationReference: true,
      emergencyContactName: true,
      emergencyContactMobile: true,
      emergencyContactRelationship: true,
    },
  },
} satisfies Prisma.EmergencyContactUpdateRequestInclude;

export type RequestWithWorker = Prisma.EmergencyContactUpdateRequestGetPayload<{
  include: typeof REQUEST_INCLUDE;
}>;

export type RequestDetailRecord = Prisma.EmergencyContactUpdateRequestGetPayload<{
  include: typeof REQUEST_INCLUDE & {
    events: { orderBy: { createdAt: 'asc' } };
  };
}>;

@Injectable()
export class EmergencyContactRequestsRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  async lockWorker(workerId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM worker_profiles WHERE id = ${workerId}::uuid FOR UPDATE
    `;
    return rows.length > 0;
  }

  async lockRequest(requestId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM emergency_contact_update_requests WHERE id = ${requestId}::uuid FOR UPDATE
    `;
    return rows.length > 0;
  }

  findOpenForWorker(workerId: string, db: Db = this.prisma) {
    return db.emergencyContactUpdateRequest.findFirst({
      where: { workerId, status: { in: OPEN_STATUSES } },
      select: { id: true, status: true },
    });
  }

  create(
    data: {
      workerId: string;
      contactName: string;
      contactMobile: string;
      contactRelationship: string | null;
      reason: string | null;
    },
    tx: Prisma.TransactionClient,
  ) {
    return tx.emergencyContactUpdateRequest.create({
      data: {
        workerId: data.workerId,
        contactName: data.contactName,
        contactMobile: data.contactMobile,
        contactRelationship: data.contactRelationship,
        reason: data.reason,
        status: 'SUBMITTED',
      },
      include: REQUEST_INCLUDE,
    });
  }

  addEvent(
    data: {
      requestId: string;
      action: string;
      fromStatus: EmergencyContactUpdateRequestStatus | null;
      toStatus: EmergencyContactUpdateRequestStatus;
      actorUserId: string;
      actorRole: string | null;
      remarks?: string | null;
    },
    tx: Prisma.TransactionClient,
  ) {
    return tx.emergencyContactUpdateRequestEvent.create({
      data: {
        requestId: data.requestId,
        action: data.action,
        fromStatus: data.fromStatus,
        toStatus: data.toStatus,
        actorUserId: data.actorUserId,
        actorRole: data.actorRole,
        remarks: data.remarks ?? null,
      },
    });
  }

  async listForWorker(workerId: string, skip: number, take: number) {
    const where: Prisma.EmergencyContactUpdateRequestWhereInput = { workerId };
    const [items, total] = await Promise.all([
      this.prisma.emergencyContactUpdateRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: REQUEST_INCLUDE,
      }),
      this.prisma.emergencyContactUpdateRequest.count({ where }),
    ]);
    return { items, total };
  }

  async listAdmin(
    filters: {
      status?: EmergencyContactUpdateRequestStatus;
      escalated?: boolean;
      workerId?: string;
      search?: string;
    },
    skip: number,
    take: number,
  ) {
    const where: Prisma.EmergencyContactUpdateRequestWhereInput = {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.escalated !== undefined ? { isEscalated: filters.escalated } : {}),
      ...(filters.workerId ? { workerId: filters.workerId } : {}),
      ...(filters.search
        ? {
            OR: [
              { contactName: { contains: filters.search, mode: 'insensitive' } },
              { worker: { name: { contains: filters.search, mode: 'insensitive' } } },
              {
                worker: {
                  applicationReference: { contains: filters.search, mode: 'insensitive' },
                },
              },
              ...(isUuid(filters.search)
                ? [{ id: filters.search }, { workerId: filters.search }]
                : []),
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.emergencyContactUpdateRequest.findMany({
        where,
        orderBy: [{ isEscalated: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
        include: REQUEST_INCLUDE,
      }),
      this.prisma.emergencyContactUpdateRequest.count({ where }),
    ]);
    return { items, total };
  }

  findByIdWithEvents(requestId: string, db: Db = this.prisma): Promise<RequestDetailRecord | null> {
    return db.emergencyContactUpdateRequest.findUnique({
      where: { id: requestId },
      include: {
        ...REQUEST_INCLUDE,
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
  }

  updateRequest(
    requestId: string,
    data: Prisma.EmergencyContactUpdateRequestUpdateInput,
    tx: Prisma.TransactionClient,
  ) {
    return tx.emergencyContactUpdateRequest.update({
      where: { id: requestId },
      data,
    });
  }

  updateWorkerEmergencyContact(
    workerId: string,
    data: { name: string; mobile: string; relationship: string | null },
    tx: Prisma.TransactionClient,
  ) {
    return tx.workerProfile.update({
      where: { id: workerId },
      data: {
        emergencyContactName: data.name,
        emergencyContactMobile: data.mobile,
        emergencyContactRelationship: data.relationship,
      },
    });
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
