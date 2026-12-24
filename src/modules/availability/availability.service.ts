import { HttpStatus, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { changedFieldNames } from '../../common/validation/fields';
import type { Actor } from '../users/users.types';
import { ServiceCategoriesService } from '../service-categories/service-categories.service';
import { WorkerSubmissionRegistry } from '../workers/worker-submission.registry';
import { WorkersService } from '../workers/workers.service';
import { AvailabilityRepository, WorkerAvailabilityRecord } from './availability.repository';
import { UpdateAvailabilityDto, WorkerAvailabilityResponse } from './dto/availability.dto';
import {
  normaliseTimeWindows,
  requiresTimeWindowsForSubmission,
  toText,
} from './domain/time-windows';
import { ServiceAreasService } from './service-areas.service';

export type AvailabilityActor =
  { kind: 'self'; userId: string } | { kind: 'admin'; actor: Actor & { userId: string } };

function toResponse(record: WorkerAvailabilityRecord): WorkerAvailabilityResponse {
  const arrangements = record.arrangements.map((a) => ({
    engagementPreference: a.engagementPreference,
    expectedSalary: a.expectedSalary,
    chargePeriod: a.chargePeriod ?? null,
    availableDays: a.availableDays,
    shiftPreference: a.shiftPreference,
    timeWindows: a.windows.map((w) => ({
      start: toText(w.startMinute),
      end: toText(w.endMinute),
    })),
  }));
  const primary = arrangements[0];
  return {
    engagementPreference: record.engagementPreference,
    engagementPreferences: record.engagementPreferences,
    categoryPreferences: record.categoryPreferences.map((cp) => ({
      categoryId: cp.categoryId,
      engagementPreferences: cp.engagementPreferences,
    })),
    arrangements,
    areas: record.areas.map((a) => ({
      id: a.id,
      name: a.name,
      city: a.city,
      pincodes: a.pincodes ?? [],
      isEnabled: a.isEnabled,
    })),
    timeWindows: record.windows.map((w) => ({
      start: toText(w.startMinute),
      end: toText(w.endMinute),
    })),
    roleAvailabilities: record.roleAvailabilities.map((r) => ({
      categoryId: r.categoryId,
      timeWindows: r.windows.map((w) => ({
        start: toText(w.startMinute),
        end: toText(w.endMinute),
      })),
    })),
    ...(primary && primary.availableDays.length > 0
      ? { availableDays: primary.availableDays }
      : {}),
    ...(primary && primary.chargePeriod !== null ? { chargePeriod: primary.chargePeriod } : {}),
  };
}

/**
 * Worker availability (FR-WP-003/005/006): engagement preference, preferred service areas and daily time windows.
 * Windows are minutes after local midnight, [start, end), one timezone (India); the specifications define no weekdays,
 * effective dates or overnight windows, so none are modelled (open decisions).
 * Search/Matching will query `worker_preferred_areas` (by area) and `worker_time_windows` (by minute range) directly
 * through this module's contract; those indexes are documented in the module README.
 */
@Injectable()
export class AvailabilityService implements OnModuleInit {
  constructor(
    private readonly repository: AvailabilityRepository,
    private readonly areas: ServiceAreasService,
    private readonly workers: WorkersService,
    private readonly registry: WorkerSubmissionRegistry,
    private readonly audit: AuditService,
    @Optional() private readonly categories?: ServiceCategoriesService,
  ) {}

  onModuleInit(): void {
    // FM-04 marks preferred locations, available timings and the engagement preference as mandatory for submission.
    this.registry.register({
      missingFor: async (workerId) => {
        const summary = await this.repository.summary(workerId);
        const missing: string[] = [];
        if (summary.areaCount === 0) missing.push('areas');
        if (summary.engagementPreferences.length === 0) missing.push('engagementPreference');
        if (
          summary.windowCount === 0 &&
          requiresTimeWindowsForSubmission(summary.engagementPreferences)
        ) {
          missing.push('timeWindows');
        }
        return missing;
      },
    });
  }

  async getMine(userId: string): Promise<WorkerAvailabilityResponse> {
    const ref = await this.workers.requireRefByUserId(userId);
    return toResponse(await this.repository.get(ref.workerId));
  }

  async updateMine(
    userId: string,
    dto: UpdateAvailabilityDto,
  ): Promise<WorkerAvailabilityResponse> {
    const ref = await this.workers.requireRefByUserId(userId);
    return this.update(ref.workerId, dto, { kind: 'self', userId });
  }

  async adminGet(workerId: string): Promise<WorkerAvailabilityResponse> {
    await this.workers.requireRefById(workerId);
    return toResponse(await this.repository.get(workerId));
  }

  async adminUpdate(
    workerId: string,
    dto: UpdateAvailabilityDto,
    actor: Actor & { userId: string },
  ): Promise<WorkerAvailabilityResponse> {
    await this.workers.requireRefById(workerId);
    return this.update(workerId, dto, { kind: 'admin', actor });
  }

  private async update(
    workerId: string,
    dto: UpdateAvailabilityDto,
    by: AvailabilityActor,
  ): Promise<WorkerAvailabilityResponse> {
    const parts = changedFieldNames(dto);
    if (parts.length === 0) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        [{ field: 'body', messages: ['at least one field must be provided'] }],
      );
    }
    // Pure validation first: nothing touches the database for an invalid or overlapping set of windows.
    const windows = dto.timeWindows ? normaliseTimeWindows(dto.timeWindows) : undefined;
    if (dto.engagementPreference !== undefined && dto.engagementPreferences !== undefined) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        [
          {
            field: 'engagementPreferences',
            messages: ['send either engagementPreference or engagementPreferences, not both'],
          },
        ],
      );
    }

    const arrangementWindows = new Map<string, ReturnType<typeof normaliseTimeWindows>>();
    if (dto.arrangements) {
      const seen = new Set<string>();
      const allowedSet = dto.engagementPreferences ? new Set(dto.engagementPreferences) : null;
      for (const arr of dto.arrangements) {
        if (seen.has(arr.engagementPreference)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [
              {
                field: 'arrangements',
                messages: ['duplicate engagementPreference is not allowed'],
              },
            ],
          );
        }
        seen.add(arr.engagementPreference);
        if (allowedSet && !allowedSet.has(arr.engagementPreference)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [
              {
                field: 'arrangements',
                messages: [
                  `${arr.engagementPreference} is not in the selected engagementPreferences`,
                ],
              },
            ],
          );
        }
        if (arr.timeWindows !== undefined) {
          arrangementWindows.set(arr.engagementPreference, normaliseTimeWindows(arr.timeWindows));
        }
      }
    }

    const roleWindows = new Map<string, ReturnType<typeof normaliseTimeWindows>>();
    if (dto.roleAvailabilities) {
      const seenRoles = new Set<string>();
      const heldCategories = new Set(await this.workers.getCategoryIds(workerId));
      for (const role of dto.roleAvailabilities) {
        if (seenRoles.has(role.categoryId)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [{ field: 'roleAvailabilities', messages: ['duplicate categoryId is not allowed'] }],
          );
        }
        seenRoles.add(role.categoryId);
        if (!heldCategories.has(role.categoryId)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [
              {
                field: 'roleAvailabilities',
                messages: ['availability can only be set for selected working roles'],
              },
            ],
          );
        }
        roleWindows.set(role.categoryId, normaliseTimeWindows(role.timeWindows));
      }
    }

    if (dto.categoryPreferences) {
      const seenCategories = new Set<string>();
      const heldCategories = new Set(await this.workers.getCategoryIds(workerId));
      for (const entry of dto.categoryPreferences) {
        if (seenCategories.has(entry.categoryId)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [{ field: 'categoryPreferences', messages: ['duplicate categoryId is not allowed'] }],
          );
        }
        seenCategories.add(entry.categoryId);
        if (!heldCategories.has(entry.categoryId)) {
          throw new DomainException(
            ErrorCode.VALIDATION_FAILED,
            'Request validation failed',
            HttpStatus.BAD_REQUEST,
            [
              {
                field: 'categoryPreferences',
                messages: ['engagement preferences can only be set for selected working roles'],
              },
            ],
          );
        }
        if (this.categories) {
          for (const engagement of entry.engagementPreferences) {
            await this.categories.assertEngagementOffered(
              entry.categoryId,
              engagement,
              'categoryPreferences',
            );
          }
        }
      }
    }

    return this.repository.transaction(async (tx) => {
      await this.repository.lockWorker(workerId, tx);

      const metadata: Record<string, unknown> = { changedParts: parts };
      if (dto.engagementPreferences !== undefined) {
        metadata.engagementPreferences = {
          from: await this.repository.currentPreferences(workerId, tx),
          to: dto.engagementPreferences,
        };
        await this.repository.setPreferences(workerId, dto.engagementPreferences, tx);
      } else if (dto.engagementPreference !== undefined) {
        metadata.engagementPreference = {
          from: (await this.repository.currentPreferences(workerId, tx))[0] ?? null,
          to: dto.engagementPreference,
        };
        await this.repository.setPreference(workerId, dto.engagementPreference, tx);
      }
      if (dto.arrangements) {
        for (const arr of dto.arrangements) {
          await this.repository.upsertArrangement(
            workerId,
            {
              engagementPreference: arr.engagementPreference,
              expectedSalary: arr.expectedSalary,
              chargePeriod: arr.chargePeriod,
              availableDays: arr.availableDays,
              shiftPreference: arr.shiftPreference,
            },
            tx,
          );
          const arrWin = arrangementWindows.get(arr.engagementPreference);
          if (arrWin !== undefined) {
            await this.repository.replaceArrangementWindows(
              workerId,
              arr.engagementPreference,
              arrWin,
              tx,
            );
          }
        }
      } else if (dto.availableDays !== undefined || dto.chargePeriod !== undefined) {
        const targets = await this.repository.currentPreferences(workerId, tx);
        for (const engagementPreference of targets) {
          await this.repository.upsertArrangement(
            workerId,
            {
              engagementPreference,
              ...(dto.availableDays !== undefined ? { availableDays: dto.availableDays } : {}),
              ...(dto.chargePeriod !== undefined ? { chargePeriod: dto.chargePeriod } : {}),
            },
            tx,
          );
        }
      }
      if (dto.areaIds) {
        const current = await this.repository.preferredAreaIds(workerId, tx);
        await this.areas.assertAssignable(dto.areaIds, current);
        const wanted = new Set(dto.areaIds);
        const held = new Set(current);
        const added = dto.areaIds.filter((id) => !held.has(id));
        const removed = current.filter((id) => !wanted.has(id));
        await this.repository.removeAreas(workerId, removed, tx);
        await this.repository.addAreas(workerId, added, tx);
        metadata.areas = { added, removed };
      }
      if (windows) {
        const before = await this.repository.currentWindows(workerId, tx);
        await this.repository.replaceWindows(workerId, windows, tx);
        metadata.timeWindows = { before: before.length, after: windows.length };
      }
      if (dto.roleAvailabilities) {
        for (const role of dto.roleAvailabilities) {
          await this.repository.replaceRoleWindows(
            workerId,
            role.categoryId,
            roleWindows.get(role.categoryId) ?? [],
            tx,
          );
        }
      }
      if (dto.categoryPreferences) {
        for (const entry of dto.categoryPreferences) {
          await this.repository.replaceCategoryEngagements(
            workerId,
            entry.categoryId,
            entry.engagementPreferences,
            tx,
          );
        }
        metadata.categoryPreferences = dto.categoryPreferences.map((entry) => ({
          categoryId: entry.categoryId,
          engagementPreferences: entry.engagementPreferences,
        }));
      }
      await this.audit.record(
        {
          action: 'availability.update',
          entityType: 'worker_availability',
          entityId: workerId,
          actorId: by.kind === 'self' ? by.userId : by.actor.userId,
          actorRole: by.kind === 'self' ? null : by.actor.roles.join(',') || null,
          metadata,
        },
        tx,
      );
      return toResponse(await this.repository.get(workerId, tx));
    });
  }
}
