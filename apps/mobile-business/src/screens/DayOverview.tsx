import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Calendar, Locale, ServiceList } from '../api';
import { useCalendarJump } from '../calendarNavigation';
import { clock } from '../calendarTouch';
import { DaySummaryPanel } from './DaySummaryPanel';
import { calendarDate } from '../day';
import { reportMoney } from '../reports';
import { dayWindows, overview } from '../dayOverview';
import { fill } from '../i18n';
import { BusinessNetworkContext, Button, Card, colors, Pressable } from '../ui';
import { WaitlistSection, type DayWaitlistProps } from './WaitlistSection';
import { screenRead, type BusinessNetwork } from '../network';
import { dayRead } from './TillCloseSection';

// Give reads whose API has no signal the same deadline and retry banner.
export function boundedRead<T>(
  network: BusinessNetwork | null,
  signal: AbortSignal,
  read: () => Promise<T>,
) {
  return dayRead(signal, network ? network.send(read, true, signal) : read());
}

interface Props extends DayWaitlistProps {
  calendar: Calendar;
  locale: Locale;
  canReport: boolean;
  canWait: boolean;
  mineId: string | null;
  staffId: string | null;
}

function Tile(props: {
  name?: string;
  label: string;
  count: number | null;
  open: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      aria-expanded={props.open}
      accessibilityLabel={(props.count ?? '—') + ' · ' + (props.name ?? props.label)}
      style={styles.tile}
      onPress={props.onPress}
    >
      <Text style={styles.tileNumber}>{props.count ?? '—'}</Text>
      <Text style={styles.tileLabel}>{props.label}</Text>
    </Pressable>
  );
}

export function DayOverview(props: Props) {
  const { api, salon, date, today, calendar, t, locale, staffId, mineId } = props;
  useCalendarJump(calendar, date, salon.role === 'staff' ? mineId : staffId);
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
        if (!signal.aborted) setServices(list);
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
  const visits = staffId
    ? calendar.appointments.filter((v) => v.staff?.id === staffId)
    : calendar.appointments;
  const totals = overview(visits, date, props.canReport, staff ? mineId : undefined);
  // The remaining gaps change even when no calendar request is made.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!hasShifts || date !== today) return;
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [hasShifts, date, today]);
  const windows = useMemo(
    () =>
      !hasShifts || date < today
        ? []
        : services && (!staff || mineId)
          ? dayWindows(calendar, services, date, staff ? mineId : staffId, now)
          : null,
    [calendar, services, date, staff, mineId, staffId, hasShifts, today, now],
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
      <Text style={styles.number}>{value}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
  const progress = fill(t.day.arrived, { x: String(totals.arrived), y: String(totals.visits) });
  const title = date === today ? t.day.today : calendarDate(date, locale);
  const render = (count: number | null, details: ReactNode) => (
    <Card>
      {props.canReport && date <= today ? (
        <DaySummaryPanel
          api={api}
          salon={salon}
          t={t}
          locale={locale}
          date={date}
          currency={currency}
          refresh={props.reload}
          title={title}
        />
      ) : (
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      )}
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
      {expanded === 'windows' &&
        (windows?.length ? (
          windows.map((w) => (
            <Text key={w.staffId + w.start}>
              {w.name} · {clock(w.start)}–{clock(w.end)}
            </Text>
          ))
        ) : failed && !windows ? (
          <Button kind="secondary" label={t.retry} onPress={() => setRetry((n) => n + 1)} />
        ) : (
          <Text>{windows ? t.day.noWindows : t.loading}</Text>
        ))}
      {expanded === 'waiting' && details}
    </Card>
  );
  return waiting ? <WaitlistSection {...props} renderSummary={render} /> : render(null, null);
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metric: { flexGrow: 1, flexShrink: 1, flexBasis: 64, minWidth: 0 },
  number: { fontSize: 18, fontWeight: '700' },
  title: { fontSize: 18, fontWeight: '700' },
  caption: { fontSize: 12, color: colors.muted },
  tile: {
    minWidth: 0,
    flex: 1,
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
  fill: { height: 5, backgroundColor: colors.ink },
});
