import { memo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Calendar, Locale } from '../api';
import { dayTitle } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';

const ShiftVisits = memo(function ShiftVisits({
  schedule,
  walkIn,
}: {
  schedule: NonNullable<Calendar['reminder']>['schedule'];
  walkIn: string;
}) {
  return (
    <>
      {' '}
      {schedule?.map((v, i) => (
        <ShiftVisit key={i} time={v.time} customer={v.customer || walkIn} />
      ))}
    </>
  );
});

export function ShiftReminderScreen({
  reminder: r,
  t,
  locale,
  open,
  snooze,
  refresh,
  refreshing,
  error,
  changeSalon,
}: {
  reminder: NonNullable<Calendar['reminder']>;
  t: Dictionary;
  locale: Locale;
  open: () => void;
  snooze: () => Promise<void>;
  refresh: () => Promise<void>;
  refreshing: boolean;
  error: string;
  changeSalon?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const submitting = useRef(false);
  const reloading = useRef(false);
  async function reload() {
    if (refreshing || reloading.current) return;
    reloading.current = true;
    try {
      await refresh();
    } finally {
      reloading.current = false;
    }
  }
  const retrySnooze = failure && !r.locked && r.canSnooze;
  const w = t.reminder;
  const missing = r.missing ? fill(w.missing, { n: String(r.missing) }) : w.review;
  const label = r.locked ? w.yesterday : w.now;
  const action = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      onPress={open}
      style={s.action}
    >
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
  const message =
    retrySnooze || error ? (
      <View style={s.error}>
        <ErrorText>{retrySnooze ? failure : error}</ErrorText>
        <Button
          disabled={busy}
          label={retrySnooze ? t.retry : t.day.refresh}
          kind="link"
          onPress={retrySnooze ? later : reload}
        />
      </View>
    ) : null;
  async function later() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailure('');
    try {
      await snooze();
    } catch (e) {
      setFailure(errorText(e, t) || t.error.network);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: r.locked ? colors.background : colors.ink }}
      contentContainerStyle={[
        s.body,
        { paddingBottom: Math.max(16, insets.bottom), paddingTop: Math.max(20, insets.top) },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={reload}
          tintColor={r.locked ? colors.ink : colors.card}
        />
      }
    >
      {r.locked ? (
        <>
          {r.today && <Heading>{dayTitle(r.today, locale)}</Heading>}
          <View style={s.banner}>
            <Text accessibilityRole="header" style={s.heading}>
              {fill(w.first, { date: r.date.slice(8) + '.' + r.date.slice(5, 7) })}
            </Text>
            <Text style={s.detail}>{missing}</Text>
            {action}
          </View>
          {message}
          <ShiftVisits schedule={r.schedule} walkIn={t.day.walkIn} />
          <Text style={s.hint}>{w.hint}</Text>
          {changeSalon && <Button kind="link" label={t.changeSalon} onPress={changeSalon} />}
        </>
      ) : (
        <>
          <View style={s.intro}>
            <View aria-hidden style={s.circle}>
              <View style={s.check} />
            </View>
            <Text accessibilityRole="header" style={[s.heading, s.title]}>
              {w.title}
            </Text>
            <Text style={[s.detail, s.center]}>
              {fill(w.ended, { time: r.end })}
              {'\n'}
              {missing}
            </Text>
          </View>
          <View style={s.stats}>
            <View accessible style={s.row}>
              <Text style={s.key}>{w.total}</Text>
              <Text style={s.value}>{r.visits}</Text>
            </View>
            <View accessible style={s.row}>
              <Text style={s.key}>{t.accounting.missing}</Text>
              <Text style={[s.value, r.missing > 0 && s.red]}>{r.missing}</Text>
            </View>
          </View>
          <View style={{ flexGrow: 1 }} />
          {message}
          {action}
          {r.canSnooze && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={w.snooze}
              disabled={busy}
              accessibilityState={{ busy, disabled: busy }}
              onPress={later}
              style={s.later}
            >
              <Text style={[s.detail, s.center]}>{busy ? t.loading : w.snooze}</Text>
            </Pressable>
          )}
        </>
      )}
    </ScrollView>
  );
}
const s = StyleSheet.create({
  body: { flexGrow: 1, paddingHorizontal: 16, gap: 12 },
  intro: { marginTop: 46, alignItems: 'center', gap: 12 },
  circle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  check: {
    width: 23,
    height: 13,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderColor: colors.ink,
    transform: [{ rotate: '-45deg' }],
    marginBottom: 4,
  },
  heading: { fontSize: 19, fontWeight: '700', color: colors.card },
  title: { fontSize: 26, textAlign: 'center' },
  detail: { fontSize: 15, color: '#c8c8c8' },
  center: { textAlign: 'center' },
  banner: { padding: 16, borderRadius: 20, backgroundColor: colors.ink, gap: 10 },
  stats: { marginTop: 12, padding: 16, borderRadius: 18, gap: 14, backgroundColor: '#242424' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  key: { flex: 1, fontSize: 16, color: colors.card },
  value: { color: colors.card, fontSize: 17, fontWeight: '700' },
  red: { color: '#ff7373' },
  action: {
    minHeight: 50,
    padding: 12,
    justifyContent: 'center',
    borderRadius: 28,
    backgroundColor: colors.card,
  },
  label: { fontSize: 16, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  later: { justifyContent: 'center', minHeight: 44 },
  hint: { color: colors.muted, fontSize: 14 },
  error: { backgroundColor: colors.card, padding: 10, borderRadius: 12 },
});

const ShiftVisit = memo(function ShiftVisit({
  time,
  customer,
}: {
  time: string;
  customer: string;
}) {
  return (
    <Card>
      <View accessible style={[s.row, { flexWrap: 'wrap' }]}>
        <Text style={s.label}>{time}</Text>
        <Text style={[s.label, { flexGrow: 1, flexBasis: '72%', textAlign: 'left' }]}>
          {customer}
        </Text>
      </View>
    </Card>
  );
});
