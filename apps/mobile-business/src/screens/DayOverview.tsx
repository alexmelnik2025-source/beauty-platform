import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Calendar, Locale, ServiceList } from '../api';
import { clock } from '../calendarTouch';
import { formatPrice } from '../day';
import { dayWindows, overview } from '../dayOverview';
import { fill } from '../i18n';
import { Card, colors, Pressable } from '../ui';
import { WaitlistSection, type DayWaitlistProps } from './WaitlistSection';

interface Props extends DayWaitlistProps {
  calendar: Calendar;
  locale: Locale;
  canReport: boolean;
  mineId: string | null;
  staffId: string | null;
}

function Tile(props: { label: string; count: number | null; open: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      aria-expanded={props.open}
      accessibilityLabel={(props.count ?? '—') + ' · ' + props.label}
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
  const [services, setServices] = useState<ServiceList | null>(null);
  const [expanded, setExpanded] = useState<'windows' | 'waiting' | null>(null);
  const hasShifts = calendar.staff.some((person) =>
    person.days.some((day) => day.date === date && day.intervals.length > 0),
  );
  useEffect(() => {
    if (!hasShifts) return;
    let current = true;
    api.services(salon.orgId, salon.locationId).then(
      (list) => {
        if (current) setServices(list);
      },
      () => {
        if (current) setServices(null);
      },
    );
    return () => {
      current = false;
    };
  }, [api, salon, props.reload, hasShifts]);
  const staff = salon.role === 'staff';
  const visits = staffId
    ? calendar.appointments.filter((v) => v.staff?.id === staffId)
    : calendar.appointments;
  const totals = overview(visits, date, props.canReport, staff ? mineId : undefined);
  const windows = useMemo(
    () =>
      !hasShifts
        ? []
        : services && (!staff || mineId)
          ? dayWindows(calendar, services, date, staff ? mineId : staffId, new Date())
          : null,
    [calendar, services, date, staff, mineId, staffId, hasShifts],
  );
  const waiting = !staff && date >= today;
  const amount = (value: number) =>
    '~' + formatPrice(value, calendar.location.currency ?? salon.currency, locale);
  const metric = (value: string | number, label: string) => (
    <View role="group" accessibilityLabel={label + ' (' + value + ')'} style={styles.metric}>
      <Text style={styles.number}>{value}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
  const progress = fill(t.day.arrived, { x: String(totals.arrived), y: String(totals.visits) });
  const render = (count: number | null, details: ReactNode) => (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {date === today ? t.day.today : t.newVisit.day}
      </Text>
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
        ) : (
          <Text>{windows ? t.day.noWindows : '—'}</Text>
        ))}
      {expanded === 'waiting' && details}
    </Card>
  );
  return waiting ? <WaitlistSection {...props} renderSummary={render} /> : render(null, null);
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6 },
  metric: { flex: 1 },
  number: { fontSize: 18, fontWeight: '700' },
  title: { fontSize: 18, fontWeight: '700' },
  caption: { fontSize: 12, color: colors.muted },
  tile: {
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
