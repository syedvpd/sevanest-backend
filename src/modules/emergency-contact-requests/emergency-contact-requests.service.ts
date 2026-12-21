import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { NotificationEvent } from '../../common/outbox/notification-events';
import { OutboxService } from '../../common/outbox/outbox.service';
import {
  DEFAULT_PAGE_SIZE,
  skipFor,
  type Page,
  type PageQueryDto,
} from '../../common/pagination/pagination';
import { AdminRoleCode } from '../users/rbac.constants';
import { UsersService } from '../users/users.service';
import { WorkersService } from '../workers/workers.service';
import {
  AddEmergencyContactRequestRemarkDto,
  AdminEmergencyContactRequestQuery,
  AdminEmergencyContactUpdateRequestDetail,
  AdminEmergencyContactUpdateRequestSummary,
  ApproveEmergencyContactRequestDto,
  CreateEmergencyContactUpdateRequestDto,
  EmergencyContactUpdateRequestView,
  OverrideEmergencyContactRequestDto,
  RejectEmergencyContactRequestDto,
} from './dto/emergency-contact-requests.dto';
import {
  EmergencyContactRequestsRepository,
  type RequestDetailRecord,
  type RequestWithWorker,
} from './emergency-contact-requests.repository';

export const EmergencyContactRequestErrorCode = {
  REQUEST_NOT_FOUND: 'EMERGENCY_CONTACT_REQUEST_NOT_FOUND',
  REQUEST_ALREADY_OPEN: 'EMERGENCY_CONTACT_REQUEST_ALREADY_OPEN',
  INVALID_TRANSITION: 'INVALID_REQUEST_TRANSITION',
  CLAIMED_BY_OTHER_REVIEWER: 'REQUEST_CLAIMED_BY_OTHER_REVIEWER',
} as const;

export interface RequestActor {
  userId: string;
  roles: string[];
}

@Injectable()
export class EmergencyContactRequestsService {
  constructor(
    private readonly repository: EmergencyContactRequestsRepository,
    private readonly workers: WorkersService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async createForWorker(
    userId: string,
    dto: CreateEmergencyContactUpdateRequestDto,
  ): Promise<EmergencyContactUpdateRequestView> {
    const ref = await this.workers.requireRefByUserId(userId);
    const owner = await this.users.findById(userId);
    if (owner?.mobile && dto.mobile === owner.mobile) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        [
          {
            field: 'mobile',
            messages: [
              'emergency contact mobile must be different from your registered mobile number',
            ],
          },
        ],
      );
    }

    const created = await this.repository.transaction(async (tx) => {
      await this.repository.lockWorker(ref.workerId, tx);
      const existing = await this.repository.findOpenForWorker(ref.workerId, tx);
      if (existing) {
        throw new DomainException(
          EmergencyContactRequestErrorCode.REQUEST_ALREADY_OPEN,
          'An emergency contact update request is already open for this worker',
          HttpStatus.CONFLICT,
        );
      }

      const row = await this.repository.create(
        {
          workerId: ref.workerId,
          contactName: dto.name,
          contactMobile: dto.mobile,
          contactRelationship: dto.relationship ?? null,
          reason: dto.reason ?? null,
        },
        tx,
      );

      await this.repository.addEvent(
        {
          requestId: row.id,
          action: 'SUBMITTED',
          fromStatus: null,
          toStatus: 'SUBMITTED',
          actorUserId: userId,
          actorRole: 'WORKER',
          remarks: dto.reason ?? null,
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.submit',
          entityType: 'emergency_contact_update_request',
          entityId: row.id,
          actorId: userId,
          actorRole: 'WORKER',
          metadata: { workerId: ref.workerId },
        },
        tx,
      );

      return row;
    });

    return this.toWorkerView(created);
  }

  async listForWorker(
    userId: string,
    query: PageQueryDto,
  ): Promise<Page<EmergencyContactUpdateRequestView>> {
    const ref = await this.workers.requireRefByUserId(userId);
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const { items, total } = await this.repository.listForWorker(
      ref.workerId,
      skipFor(query),
      limit,
    );
    return {
      data: items.map((item) => this.toWorkerView(item)),
      meta: { page, limit, total },
    };
  }

  async listAdmin(
    query: AdminEmergencyContactRequestQuery,
  ): Promise<Page<AdminEmergencyContactUpdateRequestSummary>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const { items, total } = await this.repository.listAdmin(
      {
        status: query.status,
        escalated: query.escalated,
        workerId: query.workerId,
        search: query.search,
      },
      skipFor(query),
      limit,
    );
    return {
      data: items.map((item) => this.toAdminSummary(item)),
      meta: { page, limit, total },
    };
  }

  async getAdmin(requestId: string): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const record = await this.repository.findByIdWithEvents(requestId);
    if (!record) {
      throw this.notFound();
    }
    return this.toAdminDetail(record);
  }

  async startReview(
    requestId: string,
    actor: RequestActor,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockRequest(requestId, tx))) {
        throw this.notFound();
      }
      const current = (await this.repository.findByIdWithEvents(requestId, tx))!;
      if (current.status === 'IN_REVIEW' && current.reviewerUserId === actor.userId) {
        return;
      }
      if (current.status === 'IN_REVIEW' && current.reviewerUserId !== null) {
        throw new DomainException(
          EmergencyContactRequestErrorCode.CLAIMED_BY_OTHER_REVIEWER,
          'This request is already under review by another staff member',
          HttpStatus.CONFLICT,
        );
      }
      if (current.status !== 'SUBMITTED') {
        throw new DomainException(
          EmergencyContactRequestErrorCode.INVALID_TRANSITION,
          `Cannot start review for request in ${current.status} state`,
          HttpStatus.CONFLICT,
        );
      }

      const now = new Date();
      await this.repository.updateRequest(
        requestId,
        {
          status: 'IN_REVIEW',
          reviewerUserId: actor.userId,
          reviewStartedAt: current.reviewStartedAt ?? now,
        },
        tx,
      );
      await this.repository.addEvent(
        {
          requestId,
          action: 'REVIEW_STARTED',
          fromStatus: current.status,
          toStatus: 'IN_REVIEW',
          actorUserId: actor.userId,
          actorRole: actor.roles.join(',') || null,
        },
        tx,
      );
      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.start_review',
          entityType: 'emergency_contact_update_request',
          entityId: requestId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { workerId: current.workerId },
        },
        tx,
      );
    });

    return this.getAdmin(requestId);
  }

  async addRemarks(
    requestId: string,
    dto: AddEmergencyContactRequestRemarkDto,
    actor: RequestActor,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockRequest(requestId, tx))) {
        throw this.notFound();
      }
      const current = (await this.repository.findByIdWithEvents(requestId, tx))!;
      if (current.status !== 'SUBMITTED' && current.status !== 'IN_REVIEW') {
        throw new DomainException(
          EmergencyContactRequestErrorCode.INVALID_TRANSITION,
          `Cannot add remarks to request in ${current.status} state`,
          HttpStatus.CONFLICT,
        );
      }

      await this.repository.updateRequest(requestId, { remarks: dto.remarks }, tx);
      await this.repository.addEvent(
        {
          requestId,
          action: 'REMARK_ADDED',
          fromStatus: current.status,
          toStatus: current.status,
          actorUserId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          remarks: dto.remarks,
        },
        tx,
      );
      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.remark',
          entityType: 'emergency_contact_update_request',
          entityId: requestId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { workerId: current.workerId },
        },
        tx,
      );
    });

    return this.getAdmin(requestId);
  }

  async approve(
    requestId: string,
    dto: ApproveEmergencyContactRequestDto,
    actor: RequestActor,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockRequest(requestId, tx))) {
        throw this.notFound();
      }
      const current = (await this.repository.findByIdWithEvents(requestId, tx))!;
      if (current.status !== 'SUBMITTED' && current.status !== 'IN_REVIEW') {
        throw new DomainException(
          EmergencyContactRequestErrorCode.INVALID_TRANSITION,
          `Cannot approve request in ${current.status} state`,
          HttpStatus.CONFLICT,
        );
      }
      this.assertReviewerAuthority(current, actor);

      await this.repository.lockWorker(current.workerId, tx);
      await this.repository.updateWorkerEmergencyContact(
        current.workerId,
        {
          name: current.contactName,
          mobile: current.contactMobile,
          relationship: current.contactRelationship,
        },
        tx,
      );

      const now = new Date();
      await this.repository.updateRequest(
        requestId,
        {
          status: 'COMPLETED',
          decisionByUserId: actor.userId,
          decidedAt: now,
          completedAt: now,
          remarks: dto.remarks ?? current.remarks,
          rejectionReason: null,
        },
        tx,
      );

      await this.repository.addEvent(
        {
          requestId,
          action: 'APPROVED',
          fromStatus: current.status,
          toStatus: 'APPROVED',
          actorUserId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          remarks: dto.remarks ?? null,
        },
        tx,
      );
      await this.repository.addEvent(
        {
          requestId,
          action: 'COMPLETED',
          fromStatus: 'APPROVED',
          toStatus: 'COMPLETED',
          actorUserId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          remarks: 'Worker emergency contact updated',
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.approve',
          entityType: 'emergency_contact_update_request',
          entityId: requestId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { workerId: current.workerId },
        },
        tx,
      );

      await this.outbox.notify(
        {
          event: NotificationEvent.EMERGENCY_CONTACT_UPDATE_APPROVED,
          recipients: [current.worker.userId],
          params: { requestId, status: 'COMPLETED' },
        },
        tx,
      );
    });

    return this.getAdmin(requestId);
  }

  async reject(
    requestId: string,
    dto: RejectEmergencyContactRequestDto,
    actor: RequestActor,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockRequest(requestId, tx))) {
        throw this.notFound();
      }
      const current = (await this.repository.findByIdWithEvents(requestId, tx))!;
      if (current.status !== 'SUBMITTED' && current.status !== 'IN_REVIEW') {
        throw new DomainException(
          EmergencyContactRequestErrorCode.INVALID_TRANSITION,
          `Cannot reject request in ${current.status} state`,
          HttpStatus.CONFLICT,
        );
      }
      this.assertReviewerAuthority(current, actor);

      const now = new Date();
      await this.repository.updateRequest(
        requestId,
        {
          status: 'REJECTED',
          decisionByUserId: actor.userId,
          decidedAt: now,
          rejectionReason: dto.rejectionReason,
          remarks: dto.remarks ?? current.remarks,
        },
        tx,
      );

      await this.repository.addEvent(
        {
          requestId,
          action: 'REJECTED',
          fromStatus: current.status,
          toStatus: 'REJECTED',
          actorUserId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          remarks: dto.rejectionReason,
        },
        tx,
      );

      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.reject',
          entityType: 'emergency_contact_update_request',
          entityId: requestId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { workerId: current.workerId },
        },
        tx,
      );

      await this.outbox.notify(
        {
          event: NotificationEvent.EMERGENCY_CONTACT_UPDATE_REJECTED,
          recipients: [current.worker.userId],
          params: {
            requestId,
            status: 'REJECTED',
            rejectionReason: dto.rejectionReason,
          },
        },
        tx,
      );
    });

    return this.getAdmin(requestId);
  }

  async override(
    requestId: string,
    dto: OverrideEmergencyContactRequestDto,
    actor: RequestActor,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockRequest(requestId, tx))) {
        throw this.notFound();
      }
      const current = (await this.repository.findByIdWithEvents(requestId, tx))!;
      if (current.status === 'COMPLETED') {
        throw new DomainException(
          EmergencyContactRequestErrorCode.INVALID_TRANSITION,
          'Cannot override a request that is already COMPLETED',
          HttpStatus.CONFLICT,
        );
      }

      const now = new Date();
      if (dto.decision === 'APPROVE') {
        await this.repository.lockWorker(current.workerId, tx);
        await this.repository.updateWorkerEmergencyContact(
          current.workerId,
          {
            name: current.contactName,
            mobile: current.contactMobile,
            relationship: current.contactRelationship,
          },
          tx,
        );
        await this.repository.updateRequest(
          requestId,
          {
            status: 'COMPLETED',
            decisionByUserId: actor.userId,
            decidedAt: now,
            completedAt: now,
            overriddenByUserId: actor.userId,
            overrideReason: dto.justification,
            overriddenAt: now,
            rejectionReason: null,
            remarks: dto.remarks ?? current.remarks,
          },
          tx,
        );
        await this.repository.addEvent(
          {
            requestId,
            action: 'OVERRIDDEN',
            fromStatus: current.status,
            toStatus: 'APPROVED',
            actorUserId: actor.userId,
            actorRole: actor.roles.join(',') || null,
            remarks: dto.justification,
          },
          tx,
        );
        await this.repository.addEvent(
          {
            requestId,
            action: 'COMPLETED',
            fromStatus: 'APPROVED',
            toStatus: 'COMPLETED',
            actorUserId: actor.userId,
            actorRole: actor.roles.join(',') || null,
            remarks: 'Worker emergency contact updated via Super Admin override',
          },
          tx,
        );
        await this.outbox.notify(
          {
            event: NotificationEvent.EMERGENCY_CONTACT_UPDATE_APPROVED,
            recipients: [current.worker.userId],
            params: { requestId, status: 'COMPLETED' },
          },
          tx,
        );
      } else {
        await this.repository.updateRequest(
          requestId,
          {
            status: 'REJECTED',
            decisionByUserId: actor.userId,
            decidedAt: now,
            overriddenByUserId: actor.userId,
            overrideReason: dto.justification,
            overriddenAt: now,
            rejectionReason: dto.justification,
            remarks: dto.remarks ?? current.remarks,
          },
          tx,
        );
        await this.repository.addEvent(
          {
            requestId,
            action: 'OVERRIDDEN',
            fromStatus: current.status,
            toStatus: 'REJECTED',
            actorUserId: actor.userId,
            actorRole: actor.roles.join(',') || null,
            remarks: dto.justification,
          },
          tx,
        );
        await this.outbox.notify(
          {
            event: NotificationEvent.EMERGENCY_CONTACT_UPDATE_REJECTED,
            recipients: [current.worker.userId],
            params: {
              requestId,
              status: 'REJECTED',
              rejectionReason: dto.justification,
            },
          },
          tx,
        );
      }

      await this.audit.record(
        {
          action: 'worker.emergency_contact_request.override',
          entityType: 'emergency_contact_update_request',
          entityId: requestId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { workerId: current.workerId, decision: dto.decision },
        },
        tx,
      );
    });

    return this.getAdmin(requestId);
  }

  private assertReviewerAuthority(current: RequestWithWorker, actor: RequestActor): void {
    const isSuperAdmin = actor.roles.includes(AdminRoleCode.SUPER_ADMIN);
    if (
      current.status === 'IN_REVIEW' &&
      current.reviewerUserId !== null &&
      current.reviewerUserId !== actor.userId &&
      !isSuperAdmin
    ) {
      throw new DomainException(
        EmergencyContactRequestErrorCode.CLAIMED_BY_OTHER_REVIEWER,
        'This request is claimed by another reviewer',
        HttpStatus.CONFLICT,
      );
    }
  }

  private notFound(): DomainException {
    return new DomainException(
      EmergencyContactRequestErrorCode.REQUEST_NOT_FOUND,
      'Emergency contact update request not found',
      HttpStatus.NOT_FOUND,
    );
  }

  private toWorkerView(row: RequestWithWorker): EmergencyContactUpdateRequestView {
    return {
      id: row.id,
      workerId: row.workerId,
      requestedContact: {
        name: row.contactName,
        mobile: row.contactMobile,
        relationship: row.contactRelationship,
      },
      reason: row.reason,
      status: row.status,
      remarks: row.remarks,
      rejectionReason: row.rejectionReason,
      isEscalated: row.isEscalated,
      decidedAt: row.decidedAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private toAdminSummary(row: RequestWithWorker): AdminEmergencyContactUpdateRequestSummary {
    return {
      ...this.toWorkerView(row),
      workerName: row.worker.name,
      applicationReference: row.worker.applicationReference,
      reviewerUserId: row.reviewerUserId,
      reviewStartedAt: row.reviewStartedAt,
      decisionByUserId: row.decisionByUserId,
      overriddenByUserId: row.overriddenByUserId,
      overrideReason: row.overrideReason,
      overriddenAt: row.overriddenAt,
      escalatedAt: row.escalatedAt,
      escalatedReason: row.escalatedReason,
    };
  }

  private toAdminDetail(row: RequestDetailRecord): AdminEmergencyContactUpdateRequestDetail {
    const currentContact =
      row.worker.emergencyContactName && row.worker.emergencyContactMobile
        ? {
            name: row.worker.emergencyContactName,
            mobile: row.worker.emergencyContactMobile,
            relationship: row.worker.emergencyContactRelationship,
          }
        : null;
    return {
      ...this.toAdminSummary(row),
      currentContact,
      history: row.events.map((e) => ({
        id: e.id,
        action: e.action,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actorUserId: e.actorUserId,
        actorRole: e.actorRole,
        remarks: e.remarks,
        createdAt: e.createdAt,
      })),
    };
  }
}
