import type { ClientApi } from './api';

/**
 * The booking funnel: which steps clients reach, as plain counts. The number below is made for one
 * attempt to book and lives only in memory: never on disk, never tied to the phone or the client.
 */
export type FunnelStep = 'salon_opened' | 'started' | 'times_shown' | 'no_times' | 'details_opened';

const LIFETIME = 2 * 60 * 60_000;
let current: { id: string; slug: string; since: number; sent: Set<FunnelStep> } | null = null;

/** A phone without `crypto.randomUUID` gets a UUID made here: the server accepts nothing else. */
function newAttemptId(): string {
  const uuid = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.();
  if (uuid) return uuid;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const digit = Math.floor(Math.random() * 16);
    return (char === 'x' ? digit : (digit & 3) | 8).toString(16);
  });
}

function attempt(slug: string) {
  const now = Date.now();
  if (!current || current.slug !== slug || now - current.since >= LIFETIME)
    current = { id: newAttemptId(), slug, since: now, sent: new Set() };
  return current;
}

/** The same number from the salon's page to the booked visit; another salon starts a new one. */
export function bookingAttempt(slug: string): string {
  return attempt(slug).id;
}

/** Sent without waiting; a lost answer changes nothing for the client. */
export function reportStep(api: Pick<ClientApi, 'bookingEvent'>, slug: string, step: FunnelStep) {
  const { id, sent } = attempt(slug);
  if (sent.has(step)) return;
  sent.add(step);
  void Promise.resolve()
    .then(() => api.bookingEvent(slug, { attemptId: id, step }))
    .catch(() => undefined);
}

/** The visit is booked: the next one is another attempt. */
export function endBookingAttempt() {
  current = null;
}
