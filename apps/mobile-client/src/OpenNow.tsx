import { useMemo, useSyncExternalStore } from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import type { DirectorySalon, Locale } from './api';
import { fill, type Dictionary } from './i18n';
import { oneDecimal } from './salonReviews';
import { isValidInterval, openStatus, openStatusText, salonNow } from './salon';
import { colors } from './ui';

// A page of salons often shares one local clock. Only today's hours differ between cards.
const zoneClocks = new Map<string, ReturnType<typeof salonNow>>();
let clockMinute = -1;

function localClock(minute: number, timezone: string) {
  if (clockMinute !== minute) {
    zoneClocks.clear();
    clockMinute = minute;
  }
  const clock = zoneClocks.get(timezone);
  if (clock) return clock;
  if (typeof timezone !== 'string' || !timezone) return null;
  try {
    const now = salonNow(minute * 60_000, timezone);
    zoneClocks.set(timezone, now);
    return now;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const currentMinute = () => Math.floor(Date.now() / 60_000);
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout>;

function scheduleTick() {
  timer = setTimeout(
    () => {
      for (const notify of subscribers) notify();
      if (subscribers.size) scheduleTick();
    },
    60_000 - (Date.now() % 60_000),
  );
}

export function subscribeToClock(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) scheduleTick();
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) clearTimeout(timer);
  };
}

export function useCurrentMinute() {
  return useSyncExternalStore(subscribeToClock, currentMinute, currentMinute);
}

/**
 * Tasks 363–364: "Otwarte · do 20:00" / "Zamknięte · otwarcie o 10:00" / "Zamknięte" on a salon
 * card (catalogue, map) — today's real hours of the salon, in its time zone.
 */
type OpenNowProps = {
  salon: Pick<DirectorySalon, 'timezone' | 'todayHours'>;
  t: Dictionary;
  locale: Locale;
};
export function OpenNow(props: OpenNowProps) {
  return useOpenNow(props)?.element ?? null;
}

// Directory hours have no date. Keep the first local date across card remounts
// without retaining discarded responses. A fresh response supplies a new array.
const hoursDates = new WeakMap<DirectorySalon['todayHours'], Map<string, string>>();

export function useOpenNow(props: OpenNowProps) {
  const { salon, t, locale } = props;
  const { timezone, todayHours } = salon;
  const minute = useCurrentMinute();
  return useMemo(() => {
    if (!Array.isArray(todayHours)) return null;
    // Only an explicitly empty schedule confirms a day off.
    if (todayHours.length && !todayHours.some(isValidInterval)) return null;
    const now = localClock(minute, timezone);
    if (!now) return null;
    let dates = hoursDates.get(todayHours);
    if (!dates) {
      dates = new Map();
      hoursDates.set(todayHours, dates);
    }
    const firstDate = dates.get(timezone);
    if (firstDate && firstDate !== now.date) return null;
    if (!firstDate) dates.set(timezone, now.date);
    const hours = { date: now.date, intervals: todayHours };
    const status = openStatus({ openingHours: [], todayHours: hours }, now);
    const text = openStatusText(status, t.salon, locale);
    return {
      text,
      element: (
        <Text
          accessible
          role="status"
          aria-live="polite"
          accessibilityLabel={text}
          style={styles.status}
        >
          <Text aria-hidden style={{ color: status.kind === 'open' ? colors.open : colors.muted }}>
            ●{' '}
          </Text>
          {text}
        </Text>
      ),
    };
  }, [minute, timezone, todayHours, t.salon, locale]);
}

/** The visible stars and the spoken score share the same localized number. */
type RatingProps = {
  salon: Pick<DirectorySalon, 'rating' | 'reviewCount'>;
  t: Dictionary;
  locale: Locale;
  style: TextProps['style'];
};
export function SalonRating(props: RatingProps) {
  return salonRatingContent(props)?.element ?? null;
}

export function salonRatingContent(props: RatingProps) {
  const { rating, reviewCount } = props.salon;
  if (
    rating == null ||
    !Number.isFinite(rating) ||
    rating < 1 ||
    rating > 5 ||
    !Number.isSafeInteger(reviewCount) ||
    reviewCount <= 0
  )
    return null;
  const score = oneDecimal(rating, props.locale);
  const outOfFive = fill(props.t.review.outOf, { n: score });
  const label = `${props.t.review.rating}: ${outOfFive}, ${props.t.salonReviews.title}: ${reviewCount}`;
  return {
    label,
    element: (
      <Text accessible role="img" accessibilityLabel={label} style={props.style}>
        {fill(props.t.catalog.rating, { rating: score, n: String(reviewCount) })}
      </Text>
    ),
  };
}

const styles = StyleSheet.create({
  status: { color: colors.ink, fontSize: 14, fontWeight: '600', flexShrink: 1, maxWidth: '100%' },
});
