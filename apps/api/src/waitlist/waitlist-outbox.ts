import type { Prisma } from '../generated/prisma/client';

/** Outbox types (rendered by OutboxService.renderWaitlist). */
export const WAITLIST_JOINED = 'waitlist_joined';
export const WAITLIST_FREE = 'waitlist_free';
/** Task 164: a time is held for the first client in the queue for 15 minutes. */
export const WAITLIST_OFFER = 'waitlist_offer';

export interface WaitlistNotification {
  entryId: string;
  /** waitlist_free: the first free start times, "14:30" in the salon's time zone. */
  times?: string[];
  /** waitlist_offer: the held time, "14:30" in the salon's time zone. */
  time?: string;
  holdMinutes?: number;
}

/** A queued offer that never reached dispatch is not a missed offer. Keep the client's place
 * and let the next daytime sweep recheck availability, including this same start. */
export async function releaseUnsentOffer(
  tx: Prisma.TransactionClient,
  entryId: string,
  appointmentId: string,
  offerTokenHash: string | null = null,
): Promise<void> {
  const changed = await tx.waitlistEntry.updateMany({
    where: {
      id: entryId,
      status: 'offered',
      offerAppointmentId: appointmentId,
      offerTokenHash,
    },
    data: {
      status: 'waiting',
      notifiedAt: null,
      offerTokenHash: null,
      offerAppointmentId: null,
      offerExpiresAt: null,
    },
  });
  if (changed.count) {
    await tx.appointment.updateMany({
      where: { id: appointmentId, status: 'held' },
      data: { status: 'expired' },
    });
  }
}
