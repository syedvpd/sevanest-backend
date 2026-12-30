import { Injectable } from '@nestjs/common';
import { indiaToday } from '../../common/time/india';
import { PermissionCode } from '../users/rbac.constants';
import { ReportsRepository } from './reports.repository';

export interface DashboardView {
  generatedAt: string;
  /** Only the sections the caller's role may see appear; an admin with none gets an empty object. */
  sections: {
    bookings?: { byStatus: Array<{ status: string; count: number }> };
    workers?: {
      registered: number;
      submitted: number;
      draft: number;
      verifiedAndActive: number;
    };
    pendingKyc?: { submitted: number; inReview: number; recheckDue: number };
    complaints?: { open: number; inProgress: number; escalated: number; unassigned: number };
    replacements?: { requested: number; approved: number };
    collections?: Array<{ currency: string; todayMinor: number; monthToDateMinor: number }>;
    alerts?: { open: number; critical: number; warning: number; info: number };
  };
}

const DASHBOARD_CACHE_TTL_MS = 15_000;
const MAX_DASHBOARD_CACHE_ENTRIES = 50;

/**
 * The operations dashboard (FRD FM-14 step 1: bookings, active workers, pending KYC, complaints, replacements, collections).
 * FRD section 2 gives each role a different slice ("Limited (KYC)", "Limited (support)"), so each section is shown only to a
 * caller holding the permission that already guards the same data elsewhere - the dashboard never widens access, and no
 * role-to-section table has to be invented. Counts are current, read-only and each section is one aggregate statement,
 * cached briefly per permission slice to avoid bursting aggregate queries against the DB pool.
 */
@Injectable()
export class DashboardService {
  private readonly cache = new Map<string, { expiresAt: number; value: DashboardView }>();
  private readonly inflight = new Map<string, Promise<DashboardView>>();

  constructor(private readonly repository: ReportsRepository) {}

  async build(permissions: readonly string[]): Promise<DashboardView> {
    const key = [...new Set(permissions)].sort().join(',');
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const promise = this.compute(permissions)
      .then((value) => {
        if (this.cache.size >= MAX_DASHBOARD_CACHE_ENTRIES) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey !== undefined) this.cache.delete(oldestKey);
        }
        this.cache.set(key, { expiresAt: Date.now() + DASHBOARD_CACHE_TTL_MS, value });
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  private async compute(permissions: readonly string[]): Promise<DashboardView> {
    const has = (code: string): boolean => permissions.includes(code);
    const today = indiaToday();
    const monthStart = `${today.slice(0, 8)}01`;
    const [bookings, workers, kyc, complaints, replacements, collections, alerts] =
      await Promise.all([
        has(PermissionCode.BOOKING_VIEW) ? this.repository.bookingsByStatus() : undefined,
        has(PermissionCode.WORKER_VIEW) ? this.repository.activeWorkers() : undefined,
        has(PermissionCode.VERIFICATION_REVIEW)
          ? this.repository.pendingVerificationChecks()
          : undefined,
        has(PermissionCode.SUPPORT_VIEW) ? this.repository.openTickets() : undefined,
        has(PermissionCode.REPLACEMENT_VIEW) ? this.repository.openReplacements() : undefined,
        has(PermissionCode.PAYMENT_VIEW)
          ? this.repository.collectionsSince(today, monthStart)
          : undefined,
        has(PermissionCode.ALERT_VIEW) ? this.repository.openAlerts(permissions) : undefined,
      ]);
    return {
      generatedAt: new Date().toISOString(),
      sections: {
        ...(bookings ? { bookings: { byStatus: bookings } } : {}),
        ...(workers
          ? {
              workers: {
                registered: workers.registered,
                submitted: workers.submitted,
                draft: workers.draft,
                verifiedAndActive: workers.verified,
              },
            }
          : {}),
        ...(kyc ? { pendingKyc: kyc } : {}),
        ...(complaints ? { complaints } : {}),
        ...(replacements ? { replacements } : {}),
        ...(alerts ? { alerts } : {}),
        ...(collections
          ? {
              collections: collections.map((c) => ({
                currency: c.currency,
                todayMinor: Number(c.todayMinor),
                monthToDateMinor: Number(c.monthMinor),
              })),
            }
          : {}),
      },
    };
  }
}
