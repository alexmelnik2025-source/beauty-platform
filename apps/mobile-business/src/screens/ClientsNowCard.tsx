import { memo, useEffect, useId, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { serverNow } from '../serverClock';
import type { BusinessApi } from '../api';
import type { DayLocale } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { openStatus, openStatusText, salonNow, todayHoursText, type PublicHours } from '../openNow';
import { Button, colors, ErrorText } from '../ui';
import { SalonReadCache } from './HistoryScreen';
import { readSalonCard, menuLocationCache } from './SetupCard';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

export { menuLocationCache } from './SetupCard';
const hoursCache = new SalonReadCache<PublicHours | null>();

export const ClientsNowCard = memo(function ClientsNowCard(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: DayLocale;
  salon: SalonChoice;
  reloads: number;
}) {
  const { api, salon, reloads, t, locale } = props;
  const c = t.clientsNow;
  // undefined while reading, null when online booking is switched off.
  const [hours, setHours] = useState<PublicHours | null>();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? errorText(failure.cause, t) || t.error.network : '';
  const summaryId = useId();
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => serverNow());

  // The first calendar response completes the initial load, without requesting hours again.
  const calendarRevision = Math.max(1, reloads);
  const previousRevision = useRef(calendarRevision);
  useEffect(() => {
    if (previousRevision.current !== calendarRevision) hoursCache.clear(salon);
    previousRevision.current = calendarRevision;
    const controller = new AbortController();
    const { signal } = controller;
    setFailure(null);
    setHours(undefined);
    readSalonCard(hoursCache, salon, signal, async () => {
      const location = await api.location(salon.orgId, salon.locationId);
      if (signal.aborted) return null;
      if (
        typeof location?.onlineBookingEnabled !== 'boolean' ||
        (location.onlineBookingEnabled &&
          (typeof location.slug !== 'string' || !location.slug.trim()))
      )
        throw new Error('Incomplete booking settings');
      menuLocationCache.set(salon, location, salonSelectionKey(salon));
      if (!location.onlineBookingEnabled) return null;

      const schedule = await api.publicHours(location.slug);
      // Reject incomplete replies before caching. Only an explicit empty schedule means closed.
      if (
        typeof schedule?.timezone !== 'string' ||
        !schedule.timezone.trim() ||
        !Array.isArray(schedule.openingHours) ||
        schedule.openingHours.some(
          (day) =>
            !Number.isInteger(day?.weekday) ||
            day.weekday < 1 ||
            day.weekday > 7 ||
            !Array.isArray(day.intervals),
        ) ||
        !Array.isArray(schedule.todayHours?.intervals) ||
        openStatus(schedule, salonNow(serverNow(), schedule.timezone)).kind === 'unknown'
      )
        throw new Error('Incomplete opening hours');
      return schedule;
    }).then(
      (next) => {
        if (!signal.aborted) {
          setHours(next);
          setNow(serverNow());
        }
      },
      (e: unknown) => {
        if (!signal.aborted) setFailure({ cause: e });
      },
    );
    return () => controller.abort();
  }, [api, salon, calendarRevision, attempt]);

  useEffect(() => {
    if (!hours) return;
    const timer = setInterval(() => setNow(serverNow()), 60_000);
    return () => clearInterval(timer);
  }, [hours]);

  const line = hours
    ? openStatusText(openStatus(hours, salonNow(now, hours.timezone)), c, locale)
    : hours === null
      ? t.salon.onlineOff
      : '';
  const today = hours && expanded ? todayHoursText(hours, now) : '';
  return (
    <View testID="clients-now" role="group" accessibilityLabel={c.label} accessible={false}>
      <View style={styles.compact}>
        <Text
          style={styles.title}
          role="heading"
          aria-level={2}
          aria-describedby={line ? summaryId : undefined}
          accessibilityLabel={Platform.OS !== 'web' && line ? `${c.label}: ${line}` : undefined}
        >
          {c.label}
        </Text>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              kind="secondary"
              label={t.day.refresh}
              a11yLabel={`${t.day.refresh}: ${c.label}`}
              onPress={() => setAttempt((n) => n + 1)}
            />
          </>
        ) : hours === undefined ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`${c.label}: ${t.loading}`}
            style={styles.skeleton}
          />
        ) : (
          <>
            <Text
              aria-hidden
              style={hours ? styles.line : styles.muted}
              accessibilityLabel={`${c.label}: ${line}`}
            >
              <Text nativeID={summaryId}>{line}</Text>
            </Text>
            {hours && (
              <>
                <Button
                  kind="link"
                  compact
                  label={`${t.navigation.more} ${expanded ? '▴' : '▸'}`}
                  a11yLabel={`${t.navigation.more}: ${c.label}`}
                  expanded={expanded}
                  onPress={() => setExpanded((open) => !open)}
                />
                {expanded && (
                  <View accessible accessibilityLiveRegion="polite" style={{ gap: 2 }}>
                    <Text style={styles.muted}>
                      {today ? fill(c.today, { hours: today }) : c.closedToday}
                    </Text>
                    <Text style={styles.muted}>{c.hint}</Text>
                  </View>
                )}
              </>
            )}
          </>
        )}
      </View>
    </View>
  );
});

const styles = themedStyles(() => ({
  compact: {
    backgroundColor: colors.card,
    borderRadius: 12,
    paddingVertical: 6,
    paddingHorizontal: 12,
    gap: 2,
  },
  title: { fontSize: 14, fontWeight: '700', color: colors.ink },
  line: { fontSize: 14, color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
  skeleton: { height: 16, width: '75%', borderRadius: 4, backgroundColor: colors.soft },
}));
