import { memo, useCallback, useContext, useRef, type ComponentRef, type RefObject } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { Locale, OpenVisits } from '../api';
import { dateRange, dayTitle, isScheduleDate } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { OfflineError } from '../network';
import { pluralForm } from '../plural';
import { BusinessNetworkContext, Button, colors, ErrorText, Heading, Pressable } from '../ui';
import { LoadingSkeleton } from './HistoryScreen';
import { useInlineError } from './SalonDraft';
import { isUsableOpenVisit, type OpenVisitsState } from './useOpenVisits';

type OpenVisit = OpenVisits['visits'][number];

/** "Не закрыто 16 визитов", the days and the button: the one thing to do above the news. */
export function OpenVisitsCard({
  list,
  t,
  locale,
  salonName,
  onOpen,
}: {
  list: OpenVisits;
  t: Dictionary;
  locale: Locale;
  salonName?: string;
  onOpen: () => void;
}) {
  const w = t.notifications.openVisits;
  const summary = (list.days ?? []).filter((day) => isScheduleDate(day?.date));
  const days = summary.slice(0, 3).map(({ date }) => dateRange(date, date, locale));
  if (summary.length > 3) days.push(`+${summary.length - 3}`);
  return (
    <View testID="open-visits" style={styles.black}>
      <Text style={styles.count}>
        {fill(w.count[pluralForm(locale, list.total)], { n: String(list.total) })}
      </Text>
      {!!salonName && <Text style={styles.days}>{salonName}</Text>}
      {days.length > 0 && <Text style={styles.days}>{days.join(' · ')}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={w.title}
        onPress={onOpen}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.actionText}>{w.title}</Text>
      </Pressable>
    </View>
  );
}

/** The card could not be read or renewed; keep retry available when navigation clears the banner. */
export function OpenVisitsFailure({
  state,
  t,
  incomplete,
}: {
  state: OpenVisitsState;
  t: Dictionary;
  incomplete?: boolean;
}) {
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  if (!state.failure && (!incomplete || state.loading)) return null;
  const message = !state.failure
    ? t.notifications.openVisits.loadError
    : state.failure instanceof OfflineError
      ? inlineError(t.error.network)
      : errorText(state.failure, t);
  if (!message) return null;
  return (
    <>
      <ErrorText>
        {message === t.error.generic ? t.notifications.openVisits.loadError : message}
      </ErrorText>
      <Button
        kind="secondary"
        label={t.retry}
        a11yLabel={`${t.retry}: ${t.notifications.openVisits.title}`}
        onPress={state.load}
      />
    </>
  );
}

/** «Закрыть визиты»: every visit not closed yet, by day; a row opens the visit card. */
export function OpenVisitsScreen({
  state,
  t,
  locale,
  salonName,
  showStaff,
  offset,
  onVisit,
  onBack,
}: {
  state: OpenVisitsState;
  t: Dictionary;
  locale: Locale;
  salonName?: string;
  showStaff: boolean;
  /** Where the list was scrolled to; the visit card takes the place of this screen. */
  offset: RefObject<number>;
  onVisit: (id: string) => void;
  onBack: () => void;
}) {
  const n = t.notifications;
  const w = n.openVisits;
  const { list, loading, more } = state;
  // Rows arrive in salon order. The summary includes counts beyond the loaded page.
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 280;
  const counts = new Map<string, number>();
  for (const day of list?.days ?? []) {
    if (Number.isSafeInteger(day?.count) && day.count > 0) counts.set(day.date, day.count);
  }
  const groups = new Map<
    string,
    { visit: OpenVisit; client: string; staff?: string; label: string }[]
  >();
  // Only announce the day when the same button label occurs on different days.
  const labelDays = new Map<string, string | null>();
  let incomplete = !!list?.total && !list.visits?.length;
  for (const visit of list?.visits ?? []) {
    if (!isUsableOpenVisit(visit)) {
      incomplete = true;
      continue;
    }
    const client = visit.customerName?.trim() || t.day.walkIn;
    const staff = showStaff ? visit.staffName : undefined;
    const label = [visit.time, client, visit.serviceName, staff].filter(Boolean).join(', ');
    const seen = labelDays.get(label);
    labelDays.set(label, seen === undefined || seen === visit.date ? visit.date : null);
    const row = { visit, client, staff, label };
    const group = groups.get(visit.date);
    if (group) group.push(row);
    else groups.set(visit.date, [row]);
  }
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const restored = useRef(false);
  const leaving = useRef(false);
  const openVisit = useCallback(
    (id: string) => {
      // A browser reports the end of a scroll late, when this list is gone and its offset is 0.
      if (leaving.current) return;
      leaving.current = true;
      onVisit(id);
    },
    [onVisit],
  );
  return (
    <ScrollView
      ref={scroll}
      testID="open-visits-list"
      // In a browser the refresh wrapper takes this style and must keep the list scrollable.
      style={styles.list}
      contentContainerStyle={styles.screen}
      refreshControl={
        <RefreshControl refreshing={loading && !!list} onRefresh={() => void state.load()} />
      }
      scrollEventThrottle={16}
      onScroll={(event) => {
        if (!leaving.current) offset.current = event.nativeEvent.contentOffset.y;
      }}
      onContentSizeChange={() => {
        if (restored.current) return;
        restored.current = true;
        if (offset.current > 0) scroll.current?.scrollTo({ y: offset.current, animated: false });
      }}
    >
      <View style={styles.back}>
        <Button kind="link" label={`‹ ${n.title}`} onPress={onBack} />
      </View>
      <Heading>{w.title}</Heading>
      {!!salonName && <Text style={styles.salon}>{salonName}</Text>}
      {!!list?.total && <Text style={styles.hint}>{w.hint}</Text>}
      <OpenVisitsFailure state={state} t={t} incomplete={incomplete} />
      {!list ? (
        loading && <LoadingSkeleton label={t.loading} />
      ) : list.total === 0 ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.hint}>
          {w.empty}
        </Text>
      ) : (
        Array.from(groups, ([date, visits]) => {
          const count = counts.get(date);
          const day = dayTitle(date, locale);
          return (
            <View key={date} style={styles.day}>
              <Text role="heading" aria-level={2} style={styles.dayTitle}>
                {`${day.charAt(0).toLocaleUpperCase()}${day.slice(1)}${count != null ? ` · ${count}` : ''}`}
              </Text>
              <View role="list" style={styles.card}>
                {visits.map(({ visit, client, staff, label }, i) => (
                  <VisitRow
                    key={visit.appointmentId}
                    visit={visit}
                    stacked={stacked}
                    label={labelDays.get(label) === null ? `${day}, ${label}` : label}
                    client={client}
                    staff={staff}
                    divided={i > 0}
                    onVisit={openVisit}
                  />
                ))}
              </View>
            </View>
          );
        })
      )}
      {more && <Button kind="secondary" label={t.history.more} busy={loading} onPress={more} />}
    </ScrollView>
  );
}

const VisitRow = memo(function VisitRow({
  visit,
  label,
  client,
  staff,
  stacked,
  divided,
  onVisit,
}: {
  visit: OpenVisit;
  label: string;
  client: string;
  staff?: string;
  stacked: boolean;
  divided: boolean;
  onVisit: (id: string) => void;
}) {
  const details = [visit.serviceName, staff].filter(Boolean).join(' · ');
  return (
    <View role="listitem" style={divided && styles.divided}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onVisit(visit.appointmentId)}
        style={({ pressed }) => [
          styles.row,
          stacked && styles.stacked,
          pressed && { opacity: 0.7 },
        ]}
      >
        <Text style={styles.time}>{visit.time}</Text>
        <View style={stacked ? styles.stackedWords : styles.words}>
          <Text style={styles.client}>{client}</Text>
          <Text style={styles.details}>{details}</Text>
        </View>
        {!stacked && (
          <Text aria-hidden style={styles.chevron}>
            ›
          </Text>
        )}
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  black: { backgroundColor: colors.ink, borderRadius: 18, padding: 16, gap: 4 },
  count: { color: colors.card, fontSize: 18, fontWeight: '700' },
  days: { color: colors.line, fontSize: 15 },
  action: {
    marginTop: 12,
    minHeight: 48,
    borderRadius: 13,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  actionText: { color: colors.ink, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  list: { flex: 1 },
  screen: { padding: 20, gap: 12 },
  back: { alignItems: 'flex-start' },
  salon: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 15 },
  day: { gap: 8, marginTop: 8 },
  dayTitle: { color: colors.muted, fontSize: 14, fontWeight: '600', paddingHorizontal: 2 },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  divided: { borderTopWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  stackedWords: { gap: 2 },
  time: { minWidth: 48, color: colors.ink, fontSize: 16, fontWeight: '700' },
  words: { flex: 1, minWidth: 0, gap: 2 },
  client: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  details: { color: colors.muted, fontSize: 15 },
  chevron: { color: colors.muted, fontSize: 20 },
});
