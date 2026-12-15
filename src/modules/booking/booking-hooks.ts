import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';

/** What a module that depends on Booking may react to, inside the cancelling transaction. */
export interface BookingHook {
  onCancelled(
    bookingId: string,
    actor: { kind: string; userId: string | null },
    tx: Prisma.TransactionClient,
    /** The status the booking had before this cancellation (a paid CONFIRMED booking is refunded automatically; later ones are not). */
    fromStatus: string,
  ): Promise<void>;
}

/**
 * Same one-way-dependency pattern as WorkerSubmissionRegistry: Replacement registers itself here, so Booking never imports
 * it, yet cancelling a booking that has an open replacement request closes that request in the same transaction.
 */
@Injectable()
export class BookingLifecycleHooks {
  private readonly hooks: BookingHook[] = [];

  register(hook: BookingHook): void {
    this.hooks.push(hook);
  }

  private ratedLookup: ((bookingIds: string[]) => Promise<Set<string>>) | null = null;
  private paidPaymentLookup: ((bookingIds: string[]) => Promise<Map<string, string>>) | null = null;

  /** Ratings tells Booking which of these bookings already carry a rating (for the `rate` action), so Booking never reads `ratings`. */
  registerRatedLookup(lookup: (bookingIds: string[]) => Promise<Set<string>>): void {
    this.ratedLookup = lookup;
  }

  async ratedBookingIds(bookingIds: string[]): Promise<Set<string>> {
    return this.ratedLookup ? this.ratedLookup(bookingIds) : new Set();
  }

  /** Payment tells Booking the latest paid/refunded payment id for these bookings so the receipt opens directly. */
  registerPaidPaymentLookup(lookup: (bookingIds: string[]) => Promise<Map<string, string>>): void {
    this.paidPaymentLookup = lookup;
  }

  async paidPaymentIds(bookingIds: string[]): Promise<Map<string, string>> {
    return this.paidPaymentLookup ? this.paidPaymentLookup(bookingIds) : new Map();
  }

  async cancelled(
    bookingId: string,
    actor: { kind: string; userId: string | null },
    tx: Prisma.TransactionClient,
    fromStatus: string,
  ): Promise<void> {
    for (const hook of this.hooks) {
      await hook.onCancelled(bookingId, actor, tx, fromStatus);
    }
  }
}
