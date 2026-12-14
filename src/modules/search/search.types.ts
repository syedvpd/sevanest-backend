/** Engagement values the Availability module stores (Q-38: customer-side daily/hourly are not modelled). */
export { ENGAGEMENTS, type Engagement } from '../../common/validation/engagements';
import type { Engagement } from '../../common/validation/engagements';

/**
 * What an eligible worker must satisfy. Category and area are resolved to ids by the caller (and so are already known to be
 * enabled); everything optional is simply not filtered on when absent.
 */
export interface EligibleWorkerCriteria {
  categoryId: string;
  areaId: string;
  /** Restricts the question to one worker: "is this worker eligible for the requirement?" (Booking). */
  workerId?: string;
  /** Leaves one worker out (the worker being replaced). */
  excludeWorkerId?: string;
  engagement?: Engagement;
  /** Minutes after local midnight; both or neither. A worker matches when ONE of their windows covers [from, to]. */
  window?: { fromMinute: number; toMinute: number };
  language?: string;
  minExperienceMonths?: number;
  /** Minimum average rating (only workers with at least one rating qualify). */
  minRating?: number;
  /** Required working days (e.g. ['MON', 'WED']). */
  weekdays?: string[];
  /** Maximum expected salary in minor units (paise). */
  budgetMaxMinor?: number;
  /** With a window: the date the work starts (YYYY-MM-DD, India). Workers already booked for an overlapping time on the overlapping dates are not eligible. Defaults to today. */
  startDate?: string;
  /** Booking's own check for "is this worker busy" is separate (409), so it asks eligibility without the busy rule. */
  skipBusy?: boolean;
  /** A booking that must not count as a conflict (the one being matched or confirmed). */
  excludeBookingId?: string;
  /** The customer asking: workers blocked by (or blocking) this user are never eligible for them. */
  forCustomerUserId?: string;
  /** Where distance is measured from; only used with the DISTANCE_ASC order. */
  origin?: { latitude: number; longitude: number };
}

/**
 * Orderings are stable (the id breaks every tie). None of them is a relevance score: no ranking is defined by the specs (Q-46).
 */
export type EligibleOrder =
  | 'EXPERIENCE_DESC'
  | 'EXPERIENCE_ASC'
  | 'RATING_DESC'
  | 'SUBMITTED_ASC'
  /** Nearest first from `origin`; workers without a known location come last (DEC-18). */
  | 'DISTANCE_ASC';

export interface EligibleWorker {
  id: string;
  userId: string;
  name: string;
  experienceMonths: number | null;
  engagementPreference: Engagement | null;
  categories: Array<{ code: string; name: string }>;
  languages: string[];
  serviceAreas: Array<{ id: string; name: string; city: string }>;
  availability: Array<{ startMinute: number; endMinute: number }>;
}
