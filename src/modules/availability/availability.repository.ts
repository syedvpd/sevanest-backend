import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { EngagementPreference } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { activeWorkerCondition } from '../verification/verification-eligibility';
import type { TimeWindowMinutes } from './domain/time-windows';

type Db = Prisma.TransactionClient | PrismaService;

export interface AreaRecord {
  id: string;
  name: string;
  city: string;
  isEnabled: boolean;
  pincodes: string[];
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusMeters: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const AREA_SELECT = {
  id: true,
  name: true,
  city: true,
  isEnabled: true,
  pincodes: true,
  centerLatitude: true,
  centerLongitude: true,
  radiusMeters: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ServiceAreaSelect;

export interface WorkArrangementRecord {
  engagementPreference: EngagementPreference;
  expectedSalary: number | null;
  chargePeriod?: string | null;
  availableDays: string[];
  shiftPreference: string | null;
  windows: TimeWindowMinutes[];
}

export interface RoleAvailabilityRecord {
  categoryId: string;
  windows: TimeWindowMinutes[];
}

export interface CategoryPreferenceRecord {
  categoryId: string;
  engagementPreferences: EngagementPreference[];
}

export interface WorkerAvailabilityRecord {
  engagementPreference: EngagementPreference | null;
  engagementPreferences: EngagementPreference[];
  categoryPreferences: CategoryPreferenceRecord[];
  arrangements: WorkArrangementRecord[];
  areas: AreaRecord[];
  windows: TimeWindowMinutes[];
  roleAvailabilities: RoleAvailabilityRecord[];
}

/** The only place that reads or writes `service_areas`, `worker_work_preferences`, `worker_preferred_areas`, `worker_time_windows`. */
@Injectable()
export class AvailabilityRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  // --- service area master ------------------------------------------------------------------------------------

  findAreaById(id: string, db: Db = this.prisma): Promise<AreaRecord | null> {
    return db.serviceArea.findUnique({ where: { id }, select: AREA_SELECT });
  }

  findAreasByIds(ids: string[], db: Db = this.prisma): Promise<AreaRecord[]> {
    return db.serviceArea.findMany({ where: { id: { in: ids } }, select: AREA_SELECT });
  }

  async listAreas(
    filter: { enabled?: boolean; city?: string },
    skip: number,
    take: number,
  ): Promise<{ items: AreaRecord[]; total: number }> {
    const where: Prisma.ServiceAreaWhereInput = {
      ...(filter.enabled === undefined ? {} : { isEnabled: filter.enabled }),
      ...(filter.city ? { city: { equals: filter.city, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.serviceArea.findMany({
        where,
        orderBy: [{ city: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        skip,
        take,
        select: AREA_SELECT,
      }),
      this.prisma.serviceArea.count({ where }),
    ]);
    return { items, total };
  }

  /** Distinct workers who currently qualify for matching in each preferred service area. */
  async activeWorkerCountsByArea(areaIds: string[]): Promise<Map<string, number>> {
    if (areaIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ areaId: string; count: number }>>(Prisma.sql`
      SELECT wpa.area_id AS "areaId", count(DISTINCT wp.id)::int AS count
      FROM worker_preferred_areas wpa
      JOIN worker_profiles wp ON wp.id = wpa.worker_id
      JOIN users u ON u.id = wp.user_id
      WHERE wpa.area_id = ANY(${areaIds}::uuid[])
        AND wp.onboarding_status = 'SUBMITTED'
        AND u.type = 'WORKER' AND u.status = 'ACTIVE'
        AND ${activeWorkerCondition('wp.id')}
      GROUP BY wpa.area_id`);
    return new Map(rows.map((row) => [row.areaId, row.count]));
  }

  createArea(
    data: {
      name: string;
      city: string;
      pincodes?: string[];
      centerLatitude?: number | null;
      centerLongitude?: number | null;
      radiusMeters?: number | null;
    },
    db: Db = this.prisma,
  ): Promise<AreaRecord> {
    return db.serviceArea.create({ data, select: AREA_SELECT });
  }

  /** Enabled area whose centre is nearest to the point and within its own radius (great-circle distance), or null. */
  async findAreaCovering(
    latitude: number,
    longitude: number,
    city?: string,
  ): Promise<AreaRecord | null> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM (
        SELECT id, 6371000 * 2 * asin(sqrt(
                 power(sin(radians(center_latitude - ${latitude}) / 2), 2) +
                 cos(radians(${latitude})) * cos(radians(center_latitude)) * power(sin(radians(center_longitude - ${longitude}) / 2), 2))) AS metres,
               radius_meters
        FROM service_areas
        WHERE is_enabled AND center_latitude IS NOT NULL ${city ? Prisma.sql`AND lower(city) = lower(${city})` : Prisma.empty}
      ) d
      WHERE metres <= radius_meters
      ORDER BY metres ASC, id ASC LIMIT 1`);
    return rows[0] ? this.findAreaById(rows[0].id) : null;
  }

  findEnabledAreaByName(name: string, city?: string): Promise<AreaRecord | null> {
    return this.prisma.serviceArea.findFirst({
      where: {
        isEnabled: true,
        name: { equals: name, mode: 'insensitive' },
        ...(city ? { city: { equals: city, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ city: 'asc' }, { id: 'asc' }],
      select: AREA_SELECT,
    });
  }

  async hasEnabledAreasInCity(city: string): Promise<boolean> {
    const trimmed = city.trim();
    if (!trimmed) return false;
    const row = await this.prisma.serviceArea.findFirst({
      where: {
        isEnabled: true,
        city: { equals: trimmed, mode: 'insensitive' },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async lockArea(id: string, tx: Prisma.TransactionClient): Promise<AreaRecord | null> {
    await tx.$queryRaw`SELECT id FROM service_areas WHERE id = ${id}::uuid FOR UPDATE`;
    return this.findAreaById(id, tx);
  }

  updateArea(
    id: string,
    data: {
      name?: string;
      city?: string;
      isEnabled?: boolean;
      pincodes?: string[];
      centerLatitude?: number | null;
      centerLongitude?: number | null;
      radiusMeters?: number | null;
    },
    tx: Prisma.TransactionClient,
  ): Promise<AreaRecord> {
    return tx.serviceArea.update({ where: { id }, data, select: AREA_SELECT });
  }

  // --- worker availability ------------------------------------------------------------------------------------

  /**
   * Serialises every availability change of ONE worker for the rest of the transaction without locking the Workers
   * module's table (transaction-scoped advisory lock keyed by the worker id).
   */
  async lockWorker(workerId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`worker-availability:${workerId}`}, 0))`;
  }

  async get(workerId: string, db: Db = this.prisma): Promise<WorkerAvailabilityRecord> {
    const [preferences, categoryEngagementRows, areaRows, windowRows] = await Promise.all([
      db.workerWorkPreference.findMany({
        where: { workerId },
        select: {
          engagementPreference: true,
          expectedSalary: true,
          chargePeriod: true,
          availableDays: true,
          shiftPreference: true,
        },
        orderBy: { updatedAt: 'asc' },
      }),
      db.workerCategoryEngagement.findMany({
        where: { workerId },
        select: { categoryId: true, engagementPreference: true },
        orderBy: [{ categoryId: 'asc' }, { engagementPreference: 'asc' }],
      }),
      db.workerPreferredArea.findMany({
        where: { workerId },
        select: { area: { select: AREA_SELECT } },
        orderBy: [{ area: { city: 'asc' } }, { area: { name: 'asc' } }],
      }),
      db.workerTimeWindow.findMany({
        where: { workerId },
        select: {
          categoryId: true,
          engagementPreference: true,
          startMinute: true,
          endMinute: true,
        },
        orderBy: { startMinute: 'asc' },
      }),
    ]);

    const generalWindows: TimeWindowMinutes[] = [];
    const byArrangement = new Map<EngagementPreference, TimeWindowMinutes[]>();
    const byRole = new Map<string, TimeWindowMinutes[]>();

    for (const w of windowRows) {
      const slot = { startMinute: w.startMinute, endMinute: w.endMinute };
      if (w.categoryId) {
        byRole.set(w.categoryId, [...(byRole.get(w.categoryId) ?? []), slot]);
      } else if (w.engagementPreference) {
        byArrangement.set(w.engagementPreference, [
          ...(byArrangement.get(w.engagementPreference) ?? []),
          slot,
        ]);
      } else {
        generalWindows.push(slot);
      }
    }

    const byCategoryPreference = new Map<string, EngagementPreference[]>();
    for (const row of categoryEngagementRows) {
      byCategoryPreference.set(row.categoryId, [
        ...(byCategoryPreference.get(row.categoryId) ?? []),
        row.engagementPreference,
      ]);
    }

    const engagementPreferences = preferences.map((p) => p.engagementPreference);
    return {
      engagementPreference: engagementPreferences[0] ?? null,
      engagementPreferences,
      categoryPreferences: [...byCategoryPreference.entries()].map(
        ([categoryId, categoryEngagements]) => ({
          categoryId,
          engagementPreferences: categoryEngagements,
        }),
      ),
      arrangements: preferences.map((p) => ({
        engagementPreference: p.engagementPreference,
        expectedSalary: p.expectedSalary === null ? null : Number(p.expectedSalary),
        chargePeriod: p.chargePeriod,
        availableDays: p.availableDays,
        shiftPreference: p.shiftPreference,
        windows: byArrangement.get(p.engagementPreference) ?? [],
      })),
      areas: areaRows.map((row) => row.area),
      windows: generalWindows,
      roleAvailabilities: [...byRole.entries()].map(([categoryId, windows]) => ({
        categoryId,
        windows,
      })),
    };
  }

  /** What is configured, without loading it (submission check). */
  async summary(workerId: string): Promise<{
    engagementPreference: EngagementPreference | null;
    engagementPreferences: EngagementPreference[];
    areaCount: number;
    windowCount: number;
  }> {
    const [preferences, categoryEngagements, areaCount, windowCount] = await Promise.all([
      this.prisma.workerWorkPreference.findMany({
        where: { workerId },
        select: { engagementPreference: true },
        orderBy: { updatedAt: 'asc' },
      }),
      this.prisma.workerCategoryEngagement.findMany({
        where: { workerId },
        select: { engagementPreference: true },
        orderBy: { engagementPreference: 'asc' },
      }),
      this.prisma.workerPreferredArea.count({ where: { workerId } }),
      this.prisma.workerTimeWindow.count({ where: { workerId } }),
    ]);
    const engagementPreferences =
      preferences.length > 0
        ? preferences.map((p) => p.engagementPreference)
        : [...new Set(categoryEngagements.map((c) => c.engagementPreference))];
    return {
      engagementPreference: engagementPreferences[0] ?? null,
      engagementPreferences,
      areaCount,
      windowCount,
    };
  }

  async setPreference(
    workerId: string,
    engagementPreference: EngagementPreference,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.setPreferences(workerId, [engagementPreference], tx);
  }

  async setPreferences(
    workerId: string,
    engagementPreferences: EngagementPreference[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerWorkPreference.deleteMany({
      where: { workerId, engagementPreference: { notIn: engagementPreferences } },
    });
    await tx.workerTimeWindow.deleteMany({
      where: {
        workerId,
        engagementPreference: { not: null, notIn: engagementPreferences },
      },
    });
    for (const engagementPreference of engagementPreferences) {
      await tx.workerWorkPreference.upsert({
        where: { workerId_engagementPreference: { workerId, engagementPreference } },
        create: { workerId, engagementPreference },
        update: {},
        select: { workerId: true },
      });
    }
  }

  async upsertArrangement(
    workerId: string,
    data: {
      engagementPreference: EngagementPreference;
      expectedSalary?: number | null;
      chargePeriod?: string | null;
      availableDays?: string[];
      shiftPreference?: string | null;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const update: Prisma.WorkerWorkPreferenceUpdateInput = {};
    if (data.expectedSalary !== undefined) update.expectedSalary = data.expectedSalary;
    if (data.chargePeriod !== undefined) update.chargePeriod = data.chargePeriod;
    if (data.availableDays !== undefined) update.availableDays = data.availableDays;
    if (data.shiftPreference !== undefined) update.shiftPreference = data.shiftPreference;

    await tx.workerWorkPreference.upsert({
      where: {
        workerId_engagementPreference: {
          workerId,
          engagementPreference: data.engagementPreference,
        },
      },
      create: {
        workerId,
        engagementPreference: data.engagementPreference,
        expectedSalary: data.expectedSalary ?? null,
        chargePeriod: data.chargePeriod ?? null,
        availableDays: data.availableDays ?? [],
        shiftPreference: data.shiftPreference ?? null,
      },
      update,
      select: { workerId: true },
    });
  }

  async currentPreferences(
    workerId: string,
    tx: Prisma.TransactionClient,
  ): Promise<EngagementPreference[]> {
    const rows = await tx.workerWorkPreference.findMany({
      where: { workerId },
      select: { engagementPreference: true },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((r) => r.engagementPreference);
  }

  async preferredAreaIds(workerId: string, tx: Prisma.TransactionClient): Promise<string[]> {
    const rows = await tx.workerPreferredArea.findMany({
      where: { workerId },
      select: { areaId: true },
    });
    return rows.map((r) => r.areaId);
  }

  async removeAreas(
    workerId: string,
    areaIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (areaIds.length > 0) {
      await tx.workerPreferredArea.deleteMany({ where: { workerId, areaId: { in: areaIds } } });
    }
  }

  async addAreas(workerId: string, areaIds: string[], tx: Prisma.TransactionClient): Promise<void> {
    if (areaIds.length > 0) {
      await tx.workerPreferredArea.createMany({
        data: areaIds.map((areaId) => ({ workerId, areaId })),
        skipDuplicates: true,
      });
    }
  }

  async currentWindows(
    workerId: string,
    tx: Prisma.TransactionClient,
  ): Promise<TimeWindowMinutes[]> {
    return tx.workerTimeWindow.findMany({
      where: { workerId, categoryId: null, engagementPreference: null },
      select: { startMinute: true, endMinute: true },
      orderBy: { startMinute: 'asc' },
    });
  }

  async replaceWindows(
    workerId: string,
    windows: TimeWindowMinutes[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerTimeWindow.deleteMany({
      where: { workerId, categoryId: null, engagementPreference: null },
    });
    if (windows.length > 0) {
      await tx.workerTimeWindow.createMany({
        data: windows.map((w) => ({
          workerId,
          categoryId: null,
          engagementPreference: null,
          startMinute: w.startMinute,
          endMinute: w.endMinute,
        })),
      });
    }
  }

  async replaceArrangementWindows(
    workerId: string,
    engagementPreference: EngagementPreference,
    windows: TimeWindowMinutes[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerTimeWindow.deleteMany({
      where: { workerId, categoryId: null, engagementPreference },
    });
    if (windows.length > 0) {
      await tx.workerTimeWindow.createMany({
        data: windows.map((w) => ({
          workerId,
          categoryId: null,
          engagementPreference,
          startMinute: w.startMinute,
          endMinute: w.endMinute,
        })),
      });
    }
  }

  async replaceRoleWindows(
    workerId: string,
    categoryId: string,
    windows: TimeWindowMinutes[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerTimeWindow.deleteMany({
      where: { workerId, categoryId, engagementPreference: null },
    });
    if (windows.length > 0) {
      await tx.workerTimeWindow.createMany({
        data: windows.map((w) => ({
          workerId,
          categoryId,
          engagementPreference: null,
          startMinute: w.startMinute,
          endMinute: w.endMinute,
        })),
      });
    }
  }

  async replaceCategoryEngagements(
    workerId: string,
    categoryId: string,
    engagementPreferences: EngagementPreference[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerCategoryEngagement.deleteMany({
      where: { workerId, categoryId },
    });
    if (engagementPreferences.length > 0) {
      await tx.workerCategoryEngagement.createMany({
        data: engagementPreferences.map((engagementPreference) => ({
          workerId,
          categoryId,
          engagementPreference,
        })),
        skipDuplicates: true,
      });
    }
  }
}
