import { clockText } from '../american';
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { serverNow } from '../serverClock';
import type { Calendar, Locale, ServiceList } from '../api';
import { clock } from '../calendarTouch';
import { reportMoney } from '../reports';
import { dayWindows, overview } from '../dayOverview';
import { fill } from '../i18n';
import { BusinessNetworkContext, Button, Card, colors, Pressable } from '../ui';
import { WaitlistSection, type DayWaitlistProps } from './WaitlistSection';
import { screenRead, type BusinessNetwork } from '../network';
import { dayRead } from './TillCloseSection';
import { themedStyles } from '../theme';

// Give reads whose API has no signal the same deadline and retry banner.
export function boundedRead<T>(
  network: BusinessNetwork | null,
  signal: AbortSignal,
  read: () => Promise<T>,
) {
  return dayRead(signal, network ? network.send(read, true, signal) : read());
}

function validServices(list: ServiceList) {
  return (
    Array.isArray(list) &&
    list.every(
      (service) =>
        typeof service?.active === 'boolean' &&
        (!service.active ||
          (Number.isFinite(service.durationMinutes) && Array.isArray(service.staffIds))),
    )
  );
}

interface Props extends DayWaitlistProps {
  calendar: Calendar;
  locale: Locale;
  canReport: boolean;
  canWait: boolean;
  mineId: string | null;
  /** The day is about this person only (a specialist), not the whole salon. */
  ownDay: boolean;
}

function Tile(props: {
  name?: string;
  label: string;
  count: number | null;
  open: boolean;
  onPress: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      aria-expanded={props.open}
      accessibilityLabel={(props.count ?? '—') + ' · ' + (props.name ?? props.label)}
      style={{ ...styles.tile, flexBasis: 84 * fontScale }}
      onPress={props.onPress}
    >
      <Text style={[{ color: colors.text }, styles.tileNumber]}>{props.count ?? '—'}</Text>
      <Text style={styles.tileLabel}>{props.label}</Text>
    </Pressable>
  );
}

export function DayOverview(props: Props) {
  const { api, salon, date, today, calendar, t, locale, mineId, ownDay } = props;
  const network = useContext(BusinessNetworkContext);
  const [services, setServices] = useState<ServiceList | null>(null);
  const [expanded, setExpanded] = useState<'windows' | 'waiting' | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const hasShifts = calendar.staff.some((person) =>
    person.days.some((day) => day.date === date && day.intervals.length > 0),
  );
  useEffect(() => {
    setFailed(false);
    setServices(null);
    if (!hasShifts || date < today) return;
    const controller = screenRead(() => setRetry((n) => n + 1));
    const { signal } = controller;
    boundedRead(network, signal, () => api.services(salon.orgId, salon.locationId)).then(
      (list) => {
        if (signal.aborted) return;
        if (validServices(list)) setServices(list);
        else setFailed(true);
      },
      () => {
        if (!signal.aborted) {
          setFailed(true);
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [network, api, salon, props.reload, hasShifts, date, today, retry]);
  const staff = salon.role === 'staff';
  const totals = overview(
    calendar.appointments,
    date,
    props.canReport && !staff,
    ownDay ? mineId : undefined,
  );
  // The remaining gaps change even when no calendar request is made.
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    if (!hasShifts || date !== today) return;
    const timer = setInterval(() => setNow(new Date(serverNow())), 60_000);
    return () => clearInterval(timer);
  }, [hasShifts, date, today]);
  const windows = useMemo(
    () =>
      !hasShifts || date < today
        ? []
        : services && (!ownDay || mineId)
          ? dayWindows(calendar, services, date, ownDay ? mineId : null, now)
          : null,
    [calendar, services, date, ownDay, mineId, hasShifts, today, now],
  );
  const waiting = !staff && date >= today && props.canWait;
  const currency = calendar.location.currency ?? salon.currency;
  const money = useMemo(() => reportMoney(currency, locale), [currency, locale]);
  const amount = (value: number) => '~' + money(value).replace(/\u00a0(?=\D)/g, ' ');
  const metric = (value: string | number, label: string) => (
    <View
      accessible
      role="group"
      accessibilityLabel={label + ' (' + value + ')'}
      style={[styles.metric, typeof value === 'string' && { flexBasis: 144 }]}
    >
      <Text style={[{ color: colors.text }, styles.number]}>{value}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
  const progress = fill(t.day.arrived, { x: String(totals.arrived), y: String(totals.visits) });

  const render = (count: number | null, details: ReactNode) => (
    <>
      <Card>
        <View style={styles.row}>
          {metric(totals.visits, t.day.visits)}
          {metric(totals.clients, t.clients.open)}
          {totals.expected !== null && metric(amount(totals.expected), t.day.ifAll)}
        </View>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              { width: totals.visits ? `${(100 * totals.arrived) / totals.visits}%` : '0%' },
            ]}
          />
        </View>
        <Text style={styles.caption}>
          {progress}
          {totals.earned !== null && ' · ' + fill(t.day.earned, { amount: amount(totals.earned) })}
        </Text>
        {/* A past day has no free time left to offer. */}
        {date >= today && (
          <View style={styles.row}>
            <Tile
              name={t.day.windows}
              label={date === today ? t.day.windowsToday : t.day.windows}
              count={windows?.length ?? null}
              open={expanded === 'windows'}
              onPress={() => setExpanded(expanded === 'windows' ? null : 'windows')}
            />
            {waiting && (
              <Tile
                label={t.day.waiting}
                count={count}
                open={expanded === 'waiting'}
                onPress={() => setExpanded(expanded === 'waiting' ? null : 'waiting')}
              />
            )}
          </View>
        )}
        {expanded === 'windows' &&
          (windows?.length ? (
            windows.map((w) => (
              <Text style={{ color: colors.text }} key={w.staffId + w.start}>
                {w.name} · {clockText(clock(w.start))}–{clockText(clock(w.end))}
              </Text>
            ))
          ) : failed && !windows ? (
            <Button kind="secondary" label={t.retry} onPress={() => setRetry((n) => n + 1)} />
          ) : (
            <Text style={{ color: colors.text }}>{windows ? t.day.noWindows : t.loading}</Text>
          ))}
        {expanded === 'waiting' && details}
      </Card>
    </>
  );
  return waiting ? <WaitlistSection {...props} renderSummary={render} /> : render(null, null);
}
const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metric: { flexGrow: 1, flexShrink: 1, flexBasis: 64, minWidth: 0 },
  number: { fontSize: 18, fontWeight: '700' },
  caption: { fontSize: 12, color: colors.muted },
  tile: {
    // On web the browser can enlarge text independently of fontScale.
    // Let the longest word set the minimum width before the row wraps.
    minWidth: 'auto',
    flexGrow: 1,
    flexShrink: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.soft,
    paddingHorizontal: 3,
  },
  tileNumber: { fontSize: 15, fontWeight: '700' },
  tileLabel: { fontSize: 11, color: colors.muted, textAlign: 'center' },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.soft },
  fill: { height: 5, backgroundColor: colors.accent },
}));
