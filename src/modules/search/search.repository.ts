import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { indiaToday } from '../../common/time/india';
import { workerBusyCondition } from '../../common/scheduling/worker-busy';
import { activeWorkerCondition } from '../verification/verification-eligibility';
import type { EligibleOrder, EligibleWorker, EligibleWorkerCriteria } from './search.types';

interface PageRow {
  id: string;
  userId: string;
  name: string;
  experienceMonths: number | null;
  engagementPreference: EligibleWorker['engagementPreference'];
}

const ORDER_BY: Record<EligibleOrder, Prisma.Sql> = {
  EXPERIENCE_DESC: Prisma.sql`wp.experience_months DESC NULLS LAST, wp.id ASC`,
  EXPERIENCE_ASC: Prisma.sql`wp.experience_months ASC NULLS LAST, wp.id ASC`,
  RATING_DESC: Prisma.sql`(SELECT rs.rating_sum::float8 / NULLIF(rs.rating_count, 0) FROM worker_rating_summaries rs WHERE rs.worker_id = wp.id) DESC NULLS LAST, wp.experience_months DESC NULLS LAST, wp.id ASC`,
  SUBMITTED_ASC: Prisma.sql`wp.submitted_at ASC, wp.id ASC`,
  // Replaced by distanceOrder() when an origin is known; without one it falls back to a stable order.
  DISTANCE_ASC: Prisma.sql`wp.id ASC`,
};

/** Great-circle distance (haversine, metres) from an origin to the worker's approximate address point; unknown locations sort last. */
function distanceOrder(origin: { latitude: number; longitude: number }): Prisma.Sql {
  const lat = origin.latitude;
  const lng = origin.longitude;
  return Prisma.sql`(wp.address_latitude IS NULL) ASC,
    2 * 6371000 * asin(sqrt(least(1,
      power(sin(radians(wp.address_latitude - ${lat}::float8) / 2), 2)
      + cos(radians(${lat}::float8)) * cos(radians(wp.address_latitude))
        * power(sin(radians(wp.address_longitude - ${lng}::float8) / 2), 2)))) ASC,
    wp.id ASC`;
}

/**
 * Read side of the workforce. Search is a deliberate READ-ONLY query module: it answers "who is eligible" with one
 * parameterised SQL statement over the tables that Workers, Availability, Service Categories and Verification own, because
 * correct pagination and totals need the filter and the order inside the database (a per-module id intersection cannot page).
 * It never writes. The definition of "verified" is Verification's own SQL fragment, so it cannot drift. Constant number of
 * statements per request (page, count, four batched look-ups) - no per-row queries.
 */
@Injectable()
export class SearchRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async findEligible(
    criteria: EligibleWorkerCriteria,
    order: EligibleOrder,
    skip: number,
    take: number,
  ): Promise<{ items: EligibleWorker[]; total: number }> {
    const where = this.where(criteria);
    // One statement answers both the page and the total (count(*) OVER () is computed on the already filtered set), so the
    // expensive eligibility filter runs once per search instead of twice. A page past the end returns no rows and therefore
    // no total; only then is a separate count needed.
    const rows = await this.prisma.$queryRaw<Array<PageRow & { total: number }>>(Prisma.sql`
      SELECT wp.id, wp.user_id AS "userId", wp.name,
             wp.experience_months AS "experienceMonths",
             (SELECT wpref.engagement_preference::text
              FROM worker_work_preferences wpref
              WHERE wpref.worker_id = wp.id
              ORDER BY wpref.updated_at ASC
              LIMIT 1) AS "engagementPreference",
             (count(*) OVER ())::int AS total
      FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      WHERE ${where}
      ORDER BY ${order === 'DISTANCE_ASC' && criteria.origin ? distanceOrder(criteria.origin) : ORDER_BY[order]}
      LIMIT ${take} OFFSET ${skip}`);
    let total = rows[0]?.total ?? 0;
    if (rows.length === 0 && skip > 0) {
      const totals = await this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
        SELECT count(*)::int AS total
        FROM worker_profiles wp
        JOIN users u ON u.id = wp.user_id
        WHERE ${where}`);
      total = totals[0]?.total ?? 0;
    }
    return { items: await this.hydrate(rows), total };
  }

  /** Which of the candidate start minutes are taken for this worker on a date (a held booking overlaps, or a confirmed interview/trial). */
  async takenStarts(
    workerId: string,
    date: string,
    starts: number[],
    lengthMinutes: number,
  ): Promise<Set<number>> {
    if (starts.length === 0) return new Set();
    // One statement tests every candidate window (was one query per slot: up to a dozen concurrent queries against a pool of ten).
    const [busyRows, interviews] = await Promise.all([
      this.prisma.$queryRaw<Array<{ start: number; busy: boolean }>>(Prisma.sql`
        SELECT s.m AS start, ${workerBusyCondition(Prisma.sql`${workerId}::uuid`, {
          startDate: date,
          engagement: 'HOURLY',
          fromMinute: Prisma.sql`s.m`,
          toMinute: Prisma.sql`s.m + ${lengthMinutes}::int`,
          bufferMinutes: this.config.travelBufferMinutes,
        })} AS busy
        FROM unnest(${starts}::int[]) AS s(m)`),
      this.prisma.$queryRaw<Array<{ minute: number }>>(Prisma.sql`
        SELECT (extract(hour FROM it.scheduled_at AT TIME ZONE 'Asia/Kolkata') * 60
              + extract(minute FROM it.scheduled_at AT TIME ZONE 'Asia/Kolkata'))::int AS minute
        FROM interview_trials it JOIN bookings b ON b.id = it.booking_id
        WHERE b.worker_id = ${workerId}::uuid AND it.status = 'CONFIRMED'
          AND (it.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date = ${date}::date`),
    ]);
    const busy = new Set(busyRows.filter((r) => r.busy === true).map((r) => Number(r.start)));
    const taken = new Set<number>();
    for (const from of starts) {
      const clash = interviews.some(
        (x) => x.minute < from + lengthMinutes && from < x.minute + lengthMinutes,
      );
      if (busy.has(from) || clash) taken.add(from);
    }
    return taken;
  }

  /** Batch version of `takenStarts` across multiple dates (2 statements total instead of 2 * N days). */
  async takenStartsForDates(
    workerId: string,
    dates: string[],
    startsByDate: Map<string, number[]>,
    lengthMinutes: number,
  ): Promise<Map<string, Set<number>>> {
    const out = new Map<string, Set<number>>();
    for (const date of dates) out.set(date, new Set());
    const allStarts = [...new Set([...startsByDate.values()].flat())];
    if (dates.length === 0 || allStarts.length === 0) return out;

    const fromDate = dates[0];
    const toDate = dates[dates.length - 1];
    const [busyRows, interviews] = await Promise.all([
      this.prisma.$queryRaw<Array<{ date: string; start: number; busy: boolean }>>(Prisma.sql`
        SELECT d.dt AS date, s.m AS start, ${workerBusyCondition(Prisma.sql`${workerId}::uuid`, {
          startDate: Prisma.sql`d.dt`,
          engagement: 'HOURLY',
          fromMinute: Prisma.sql`s.m`,
          toMinute: Prisma.sql`s.m + ${lengthMinutes}::int`,
          bufferMinutes: this.config.travelBufferMinutes,
        })} AS busy
        FROM unnest(${dates}::text[]) AS d(dt)
        CROSS JOIN unnest(${allStarts}::int[]) AS s(m)`),
      this.prisma.$queryRaw<Array<{ date: string; minute: number }>>(Prisma.sql`
        SELECT (it.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date,
               (extract(hour FROM it.scheduled_at AT TIME ZONE 'Asia/Kolkata') * 60
                + extract(minute FROM it.scheduled_at AT TIME ZONE 'Asia/Kolkata'))::int AS minute
        FROM interview_trials it JOIN bookings b ON b.id = it.booking_id
        WHERE b.worker_id = ${workerId}::uuid AND it.status = 'CONFIRMED'
          AND (it.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date >= ${fromDate}::date
          AND (it.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date <= ${toDate}::date`),
    ]);

    const busyByDate = new Map<string, Set<number>>();
    for (const r of busyRows) {
      if (r.busy === true) {
        const set = busyByDate.get(r.date) ?? new Set<number>();
        set.add(Number(r.start));
        busyByDate.set(r.date, set);
      }
    }
    const interviewsByDate = new Map<string, number[]>();
    for (const r of interviews) {
      const arr = interviewsByDate.get(r.date) ?? [];
      arr.push(Number(r.minute));
      interviewsByDate.set(r.date, arr);
    }

    for (const date of dates) {
      const starts = startsByDate.get(date) ?? [];
      const busy = busyByDate.get(date);
      const dayInterviews = interviewsByDate.get(date) ?? [];
      const taken = out.get(date)!;
      for (const from of starts) {
        const clash = dayInterviews.some(
          (minute) => minute < from + lengthMinutes && from < minute + lengthMinutes,
        );
        if (busy?.has(from) || clash) taken.add(from);
      }
    }
    return out;
  }

  /** True when the customer has blocked, or been blocked by, anyone (such a customer's search cannot share cached pages). */
  async hasBlocks(userId: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ one: number }>>(Prisma.sql`
      SELECT 1 AS one FROM user_blocks
      WHERE blocker_user_id = ${userId}::uuid OR blocked_user_id = ${userId}::uuid LIMIT 1`);
    return rows.length > 0;
  }

  /**
   * Customer visibility of specific workers (profile, shortlist): active account, submitted profile, fully verified. Unlike
   * `findEligible` it does not ask for a category or area. Ineligible and unknown ids are simply absent.
   */
  async findVisibleByIds(ids: string[], forCustomerUserId?: string): Promise<EligibleWorker[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.$queryRaw<PageRow[]>(Prisma.sql`
      SELECT wp.id, wp.user_id AS "userId", wp.name,
             wp.experience_months AS "experienceMonths",
             (SELECT wpref.engagement_preference::text
              FROM worker_work_preferences wpref
              WHERE wpref.worker_id = wp.id
              ORDER BY wpref.updated_at ASC
              LIMIT 1) AS "engagementPreference"
      FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      WHERE wp.id = ANY(${ids}::uuid[])
        AND wp.onboarding_status = 'SUBMITTED'
        AND u.type = 'WORKER' AND u.status = 'ACTIVE'
        AND wp.blacklisted_at IS NULL
        AND ${activeWorkerCondition('wp.id')}
        AND ${this.notBlocked(forCustomerUserId)}`);
    return this.hydrate(rows);
  }

  /**
   * Which of these workers are fully verified and eligible to be shown (same conditions as findVisibleByIds, ids only, one cheap
   * statement). Used to state `verified` for a worker the customer already deals with. Blocks are not considered: they hide a
   * worker from one customer but do not change whether the worker is verified.
   */
  async verifiedIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT wp.id
      FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      WHERE wp.id = ANY(${ids}::uuid[])
        AND wp.onboarding_status = 'SUBMITTED'
        AND u.type = 'WORKER' AND u.status = 'ACTIVE'
        AND wp.blacklisted_at IS NULL
        AND ${activeWorkerCondition('wp.id')}`);
    return new Set(rows.map((r) => r.id));
  }

  /** Ids of the best-rated visible workers (see SearchService.topRated), optionally only those serving one area. */
  async topRatedIds(
    customerUserId: string,
    areaId: string | undefined,
    limit: number,
  ): Promise<Array<{ id: string }>> {
    const area = areaId
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM worker_preferred_areas wpa WHERE wpa.worker_id = wp.id AND wpa.area_id = ${areaId}::uuid)`
      : Prisma.empty;
    return this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT wp.id
      FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      JOIN worker_rating_summaries rs ON rs.worker_id = wp.id AND rs.rating_count > 0
      WHERE wp.onboarding_status = 'SUBMITTED'
        AND u.type = 'WORKER' AND u.status = 'ACTIVE'
        AND wp.blacklisted_at IS NULL
        AND ${activeWorkerCondition('wp.id')}
        AND ${this.notBlocked(customerUserId)}
        ${area}
      ORDER BY rs.rating_sum::float8 / rs.rating_count DESC, rs.rating_count DESC, wp.id
      LIMIT ${limit}`);
  }

  /** Completed-job count and the newest visible written review (first 120 characters) of each worker, two statements in total. */
  async topRatedExtras(
    ids: string[],
  ): Promise<Map<string, { completedJobs: number; snippet: string | null }>> {
    const out = new Map<string, { completedJobs: number; snippet: string | null }>();
    if (ids.length === 0) return out;
    const [jobs, reviews] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>(Prisma.sql`
        SELECT worker_id AS id, count(*)::int AS n FROM bookings
        WHERE worker_id = ANY(${ids}::uuid[]) AND status = 'COMPLETED' GROUP BY worker_id`),
      this.prisma.$queryRaw<Array<{ id: string; snippet: string }>>(Prisma.sql`
        SELECT DISTINCT ON (r.worker_id) r.worker_id AS id, left(btrim(r.review_text), 120) AS snippet
        FROM ratings r
        WHERE r.worker_id = ANY(${ids}::uuid[]) AND r.status = 'VISIBLE' AND btrim(coalesce(r.review_text, '')) <> ''
        ORDER BY r.worker_id, r.created_at DESC, r.id DESC`),
    ]);
    for (const id of ids) out.set(id, { completedJobs: 0, snippet: null });
    for (const j of jobs) out.get(j.id)!.completedJobs = j.n;
    for (const v of reviews) out.get(v.id)!.snippet = v.snippet;
    return out;
  }

  /**
   * Visible (not moderated away) reviews of one worker, newest first, with the reviewer's FIRST NAME only. Callers have already
   * checked the worker is visible to customers.
   */
  async listVisibleReviews(
    workerId: string,
    skip: number,
    take: number,
  ): Promise<{
    items: Array<{
      score: number;
      comment: string | null;
      tags: string[];
      createdAt: Date;
      reviewerFirstName: string | null;
    }>;
    total: number;
  }> {
    const [items, totals] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          score: number;
          comment: string | null;
          tags: string[];
          createdAt: Date;
          reviewerFirstName: string | null;
        }>
      >(Prisma.sql`
        SELECT r.score::int AS score, r.review_text AS comment, COALESCE(r.tags, ARRAY[]::text[]) AS tags, r.created_at AS "createdAt",
               NULLIF(split_part(btrim(cp.name), ' ', 1), '') AS "reviewerFirstName"
        FROM ratings r
        LEFT JOIN customer_profiles cp ON cp.user_id = r.customer_user_id
        WHERE r.worker_id = ${workerId}::uuid AND r.status = 'VISIBLE'
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ${take} OFFSET ${skip}`),
      this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
        SELECT count(*)::int AS total FROM ratings r
        WHERE r.worker_id = ${workerId}::uuid AND r.status = 'VISIBLE'`),
    ]);
    return { items, total: totals[0]?.total ?? 0 };
  }

  /** Number of visible (not moderated away) reviews of one worker per score. */
  async reviewDistribution(workerId: string): Promise<Map<number, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ score: number; n: number }>>(Prisma.sql`
      SELECT r.score::int AS score, count(*)::int AS n FROM ratings r
      WHERE r.worker_id = ${workerId}::uuid AND r.status = 'VISIBLE' GROUP BY r.score`);
    return new Map(rows.map((r) => [r.score, r.n]));
  }

  /** Enabled categories of those of these workers that are visible to the customer (others are absent). One statement. */
  async visibleCategories(
    ids: string[],
    forCustomerUserId: string,
  ): Promise<Map<string, Array<{ code: string; name: string }>>> {
    const out = new Map<string, Array<{ code: string; name: string }>>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.$queryRaw<Array<{ id: string; code: string; name: string }>>(
      Prisma.sql`
      SELECT wp.id, sc.code, sc.name
      FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      LEFT JOIN worker_skills ws ON ws.worker_id = wp.id
      LEFT JOIN service_categories sc ON sc.id = ws.category_id AND sc.is_enabled
      WHERE wp.id = ANY(${ids}::uuid[])
        AND wp.onboarding_status = 'SUBMITTED'
        AND u.type = 'WORKER' AND u.status = 'ACTIVE'
        AND wp.blacklisted_at IS NULL
        AND ${activeWorkerCondition('wp.id')}
        AND ${this.notBlocked(forCustomerUserId)}
      ORDER BY sc.code`,
    );
    for (const r of rows) {
      const list = out.get(r.id) ?? [];
      if (r.code) list.push({ code: r.code, name: r.name });
      out.set(r.id, list);
    }
    return out;
  }

  /** Aggregate rating of each given worker (workers with no rating are absent). */
  async ratingSummaries(ids: string[]): Promise<Map<string, { sum: number; count: number }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ id: string; sum: number; count: number }>>(
      Prisma.sql`
      SELECT worker_id AS id, rating_sum AS sum, rating_count AS count
      FROM worker_rating_summaries WHERE worker_id = ANY(${ids}::uuid[]) AND rating_count > 0`,
    );
    return new Map(rows.map((r) => [r.id, { sum: r.sum, count: r.count }]));
  }

  /** Cheap yes/no for one worker: the same eligibility, one statement, no hydration. */
  async isEligible(criteria: EligibleWorkerCriteria): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT wp.id FROM worker_profiles wp
      JOIN users u ON u.id = wp.user_id
      WHERE ${this.where(criteria)}
      LIMIT 1`);
    return rows.length === 1;
  }

  private where(c: EligibleWorkerCriteria): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`wp.onboarding_status = 'SUBMITTED'`,
      Prisma.sql`u.type = 'WORKER' AND u.status = 'ACTIVE'`,
      // DEC-06: a blacklisted worker is never searchable, matchable or bookable.
      Prisma.sql`wp.blacklisted_at IS NULL`,
      activeWorkerCondition('wp.id'),
      Prisma.sql`EXISTS (SELECT 1 FROM worker_skills ws WHERE ws.worker_id = wp.id AND ws.category_id = ${c.categoryId}::uuid)`,
      Prisma.sql`EXISTS (SELECT 1 FROM worker_preferred_areas wpa WHERE wpa.worker_id = wp.id AND wpa.area_id = ${c.areaId}::uuid)`,
    ];
    if (c.workerId) {
      conditions.push(Prisma.sql`wp.id = ${c.workerId}::uuid`);
    }
    if (c.excludeWorkerId) {
      conditions.push(Prisma.sql`wp.id <> ${c.excludeWorkerId}::uuid`);
    }
    if (c.engagement) {
      conditions.push(
        Prisma.sql`(
          EXISTS (
            SELECT 1 FROM worker_category_engagements wce
            WHERE wce.worker_id = wp.id
              AND wce.category_id = ${c.categoryId}::uuid
              AND wce.engagement_preference = ${c.engagement}::"EngagementPreference"
          )
          OR (
            NOT EXISTS (
              SELECT 1 FROM worker_category_engagements wce_any
              WHERE wce_any.worker_id = wp.id
                AND wce_any.category_id = ${c.categoryId}::uuid
            )
            AND EXISTS (
              SELECT 1 FROM worker_work_preferences wwp
              WHERE wwp.worker_id = wp.id
                AND wwp.engagement_preference = ${c.engagement}::"EngagementPreference"
            )
          )
        )`,
      );
    }
    if (c.window) {
      const engagementMatch = c.engagement
        ? Prisma.sql`AND (tw.engagement_preference IS NULL OR tw.engagement_preference = ${c.engagement}::"EngagementPreference")`
        : Prisma.empty;
      conditions.push(
        Prisma.sql`EXISTS (
          SELECT 1 FROM worker_time_windows tw
          WHERE tw.worker_id = wp.id
            AND (tw.category_id IS NULL OR tw.category_id = ${c.categoryId}::uuid)
            ${engagementMatch}
            AND tw.start_minute <= ${c.window.fromMinute}
            AND tw.end_minute >= ${c.window.toMinute}
        )`,
      );
    }
    if (c.window && !c.skipBusy) {
      conditions.push(
        Prisma.sql`NOT ${workerBusyCondition(Prisma.sql`wp.id`, {
          startDate: c.startDate ?? indiaToday(),
          engagement: c.engagement,
          fromMinute: c.window.fromMinute,
          toMinute: c.window.toMinute,
          excludeBookingId: c.excludeBookingId,
          bufferMinutes: this.config.travelBufferMinutes,
        })}`,
      );
    }
    if (c.language) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM worker_languages wl WHERE wl.worker_id = wp.id AND wl.language_code = ${c.language})`,
      );
    }
    if (c.minExperienceMonths !== undefined) {
      conditions.push(
        Prisma.sql`COALESCE(
          (SELECT ws.experience_months FROM worker_skills ws WHERE ws.worker_id = wp.id AND ws.category_id = ${c.categoryId}::uuid),
          wp.experience_months
        ) >= ${c.minExperienceMonths}`,
      );
    }
    if (c.minRating !== undefined) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM worker_rating_summaries rs WHERE rs.worker_id = wp.id AND rs.rating_count > 0 AND rs.rating_sum::float8 / rs.rating_count >= ${c.minRating})`,
      );
    }
    if (c.weekdays && c.weekdays.length > 0) {
      const engagementFilter = c.engagement
        ? Prisma.sql`AND wwp.engagement_preference = ${c.engagement}::"EngagementPreference"`
        : Prisma.empty;
      conditions.push(
        Prisma.sql`EXISTS (
          SELECT 1 FROM worker_work_preferences wwp
          WHERE wwp.worker_id = wp.id
            ${engagementFilter}
            AND (cardinality(wwp.available_days) = 0 OR wwp.available_days @> ${c.weekdays}::text[])
        )`,
      );
    }
    if (c.budgetMaxMinor !== undefined) {
      const maxRupees = c.budgetMaxMinor / 100;
      if (c.engagement) {
        conditions.push(
          Prisma.sql`(COALESCE(
            (SELECT wwp.expected_salary FROM worker_work_preferences wwp WHERE wwp.worker_id = wp.id AND wwp.engagement_preference = ${c.engagement}::"EngagementPreference"),
            wp.expected_salary
          ) IS NULL OR COALESCE(
            (SELECT wwp.expected_salary FROM worker_work_preferences wwp WHERE wwp.worker_id = wp.id AND wwp.engagement_preference = ${c.engagement}::"EngagementPreference"),
            wp.expected_salary
          ) <= ${maxRupees})`,
        );
      } else {
        conditions.push(
          Prisma.sql`(wp.expected_salary IS NULL OR wp.expected_salary <= ${maxRupees})`,
        );
      }
    }
    conditions.push(this.notBlocked(c.forCustomerUserId));
    return Prisma.join(conditions, ' AND ');
  }

  /** A block in either direction between the customer and the worker's account hides the worker from that customer. */
  private notBlocked(customerUserId: string | undefined): Prisma.Sql {
    if (!customerUserId) return Prisma.sql`TRUE`;
    return Prisma.sql`NOT EXISTS (
      SELECT 1 FROM user_blocks ub
      WHERE (ub.blocker_user_id = ${customerUserId}::uuid AND ub.blocked_user_id = wp.user_id)
         OR (ub.blocker_user_id = wp.user_id AND ub.blocked_user_id = ${customerUserId}::uuid))`;
  }

  private async hydrate(rows: PageRow[]): Promise<EligibleWorker[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [categories, languages, areas, windows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ workerId: string; code: string; name: string }>>(Prisma.sql`
        SELECT ws.worker_id AS "workerId", sc.code, sc.name
        FROM worker_skills ws JOIN service_categories sc ON sc.id = ws.category_id
        WHERE ws.worker_id = ANY(${ids}::uuid[]) AND sc.is_enabled
        ORDER BY sc.code`),
      this.prisma.$queryRaw<Array<{ workerId: string; code: string }>>(Prisma.sql`
        SELECT worker_id AS "workerId", language_code AS code
        FROM worker_languages WHERE worker_id = ANY(${ids}::uuid[])
        ORDER BY language_code`),
      this.prisma.$queryRaw<Array<{ workerId: string; id: string; name: string; city: string }>>(
        Prisma.sql`
        SELECT wpa.worker_id AS "workerId", sa.id, sa.name, sa.city
        FROM worker_preferred_areas wpa JOIN service_areas sa ON sa.id = wpa.area_id
        WHERE wpa.worker_id = ANY(${ids}::uuid[]) AND sa.is_enabled
        ORDER BY sa.city, sa.name, sa.id`,
      ),
      this.prisma.$queryRaw<Array<{ workerId: string; startMinute: number; endMinute: number }>>(
        Prisma.sql`
        SELECT DISTINCT worker_id AS "workerId", start_minute AS "startMinute", end_minute AS "endMinute"
        FROM worker_time_windows WHERE worker_id = ANY(${ids}::uuid[])
        ORDER BY start_minute`,
      ),
    ]);
    const group = <T extends { workerId: string }>(list: T[]): Map<string, T[]> => {
      const map = new Map<string, T[]>();
      for (const item of list) map.set(item.workerId, [...(map.get(item.workerId) ?? []), item]);
      return map;
    };
    const cat = group(categories);
    const lang = group(languages);
    const area = group(areas);
    const win = group(windows);
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      experienceMonths: r.experienceMonths,
      engagementPreference: r.engagementPreference,
      categories: (cat.get(r.id) ?? []).map((c) => ({ code: c.code, name: c.name })),
      languages: (lang.get(r.id) ?? []).map((l) => l.code),
      serviceAreas: (area.get(r.id) ?? []).map((a) => ({ id: a.id, name: a.name, city: a.city })),
      availability: (win.get(r.id) ?? []).map((w) => ({
        startMinute: w.startMinute,
        endMinute: w.endMinute,
      })),
    }));
  }
}
