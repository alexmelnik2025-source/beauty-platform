import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';

const MANAGE_LINK_DAYS_AFTER_VISIT = 7;

/** A manage link lives until the same local time a week after the visit, also when the clocks change. */
export function manageLinkExpiry(startAt: Date, timezone: string): Date {
  const { date, minute } = instantToLocal(startAt.getTime(), timezone);
  return new Date(zonedToInstant(addDays(date, MANAGE_LINK_DAYS_AFTER_VISIT), minute, timezone));
}
