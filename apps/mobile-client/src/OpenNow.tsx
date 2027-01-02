import { useMemo, useSyncExternalStore } from 'react';
import { Text, type TextProps } from 'react-native';
import type { DirectorySalon, Locale } from './api';
import { fill, type Dictionary } from './i18n';
import { oneDecimal } from './salonReviews';
import { isValidInterval, openStatus, openStatusText, salonNow, type OpenStatus } from './salon';
import { colors } from './ui';
import { themedStyles } from './theme';

// A page of salons often shares one local clock. Only today's hours differ between cards.
type LocalTime = ReturnType<typeof salonNow>;
type ZoneClock = LocalTime & { change?: { before: number; after: number } };
const zoneClocks = new Map<string, ZoneClock>();
let clockMinute = -1;
// The predicted midnight changes when the offset changes, even within the same date.
const midnights = new Map<string, { minute: number; change: ZoneClock['change'] }>();

// Find the first minute where the wall clock diverges from elapsed time.
// Check the predicted midnight once per zone and offset for the day.
function zoneClock(minute: number, timezone: string): ZoneClock {
  const now = salonNow(minute * 60_000, timezone);
  const midnight = minute + 1440 - now.minute;
  const cached = midnights.get(timezone);
  if (cached?.minute === midnight) return { ...now, change: cached.change };
  const change = clockChange(now, minute, timezone, midnight);
  midnights.set(timezone, { minute: midnight, change });
  return { ...now, change };
}

function clockChange(now: LocalTime, minute: number, timezone: string, midnight: number) {
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (clock.format(midnight * 60_000) === '00:00') return;
  let low = 0;
  let high = midnight - minute;
  const at = (delta: number) => salonNow((minute + delta) * 60_000, timezone);
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    const local = at(mid);
    if (local.date === now.date && local.minute === now.minute + mid) low = mid;
    else high = mid;
  }
  const next = at(high);
  if (next.date !== now.date) return;
  return { before: now.minute + high, after: next.minute };
}

function cardStatus(intervals: DirectorySalon['todayHours'], now: ZoneClock): OpenStatus {
  const schedule = { openingHours: [], todayHours: { date: now.date, intervals } };
  const status = openStatus(schedule, now);
  const { change } = now;
  if (!change) return status;
  const clock = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  // A boundary before the jump is still reachable. Otherwise resume at the
  // first real minute after the jump, including a second pass through a shift.
  if (status.kind === 'open' && status.until < clock(change.before)) return status;
  if (status.kind === 'opensToday' && status.at < clock(change.before)) return status;
  const next = openStatus(schedule, { ...now, minute: change.after });
  if (status.kind === 'open')
    return next.kind === 'open' ? next : { kind: 'open', until: clock(change.after) };
  return next.kind === 'open' ? { kind: 'opensToday', at: clock(change.after) } : next;
}

function localClock(minute: number, timezone: string) {
  if (clockMinute !== minute) {
    zoneClocks.clear();
    clockMinute = minute;
  }
  const clock = zoneClocks.get(timezone);
  if (clock) return clock;
  if (typeof timezone !== 'string' || !timezone) return null;
  try {
    const now = zoneClock(minute, timezone);
    zoneClocks.set(timezone, now);
    return now;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const currentMinute = () => Math.floor(Date.now() / 60_000);
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function scheduleTick() {
  timer = setTimeout(
    () => {
      scheduleTick();
      for (const notify of [...subscribers]) if (subscribers.has(notify)) notify();
    },
    60_000 - (Date.now() % 60_000),
  );
}

export function subscribeToClock(notify: () => void) {
  subscribers.add(notify);
  if (timer === undefined) scheduleTick();
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) {
      clearTimeout(timer);
      timer = undefined;
    }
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
    const status = cardStatus(todayHours, now);
    const text = openStatusText(status, t.salon, locale, timezone);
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

const styles = themedStyles(() => ({
  status: { color: colors.ink, fontSize: 14, fontWeight: '600', flexShrink: 1, maxWidth: '100%' },
}));
