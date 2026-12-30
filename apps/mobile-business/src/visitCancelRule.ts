import type { SalonChoice } from './screens/SalonsScreen';

export const CANCEL_WINDOW_MS = 12 * 60 * 60 * 1000;

// The API supplies an absolute instant, including the offset for the salon's visit.
export function cancelRequiresOwner(start: number, role: SalonChoice['role'], now: number) {
  return (
    role !== 'owner' &&
    (!Number.isFinite(start) || !Number.isFinite(now) || now >= start + CANCEL_WINDOW_MS)
  );
}
