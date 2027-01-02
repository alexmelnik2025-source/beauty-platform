import type { Locale } from '../../api';
import { formatInstant } from '../../format';

/** "4 grudnia": the day of a visit or a purchase, in the salon's time zone. */
export function shortDate(iso: string, timeZone: string, locale: Locale) {
  return formatInstant(iso, locale, { timeZone, day: 'numeric', month: 'long' });
}
