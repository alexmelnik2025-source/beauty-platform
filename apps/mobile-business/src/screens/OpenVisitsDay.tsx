import { clockText } from '../american';
import { memo, useCallback, useRef, type RefObject } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { dateRange } from '../day';
import { fill, type Dictionary } from '../i18n';
import { pluralForm } from '../plural';
import { Button, colors, Heading, Pressable } from '../ui';
import { FilterChip } from './ClientFiltersSheet';
import { LoadingSkeleton } from './HistoryScreen';
import { openVisitDays, type OpenVisit } from './openVisitDays';
import { OpenVisitsFailure, OpenVisitsList } from './OpenVisitsScreen';
import { openVisitsWords } from './openVisitsWords';
import type { OpenVisitsState } from './useOpenVisits';
import { themedStyles } from '../theme';

/** One day of «Закрыть визиты»: a row opens the visit card, the button settles them in turn. */
export function OpenVisitsDay({
  state,
  date,
  staff,
  t,
  locale,
  salonName,
  showStaff,
  offset,
  onStaff,
  onVisit,
  onQueue,
  onBack,
}: {
  state: OpenVisitsState;
  date: string;
  /** The specialist picked above the list; null = everybody. */
  staff: string | null;
  t: Dictionary;
  locale: Locale;
  salonName?: string;
  /** False for a specialist: the visits are their own. */
  showStaff: boolean;
  offset: RefObject<number>;
  onStaff: (name: string | null) => void;
  onVisit: (id: string) => void;
  /** Settle these visits one after another; absent when this person may not change visits. */
  onQueue?: (visits: OpenVisit[]) => void;
  onBack: () => void;
}) {
  const w = openVisitsWords[locale];
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 280;
  const { days, incomplete } = openVisitDays(state.list);
  const day = days.find((item) => item.date === date);
  const loaded = day?.visits ?? [];
  const count = day?.count ?? 0;
  const byStaff = new Map<string, number>();
  for (const { staffName } of loaded) byStaff.set(staffName, (byStaff.get(staffName) ?? 0) + 1);
  const picked = showStaff && staff !== null && byStaff.has(staff) ? staff : null;
  const visits = picked === null ? loaded : loaded.filter((visit) => visit.staffName === picked);
  const left = picked === null ? count : visits.length;
  const leaving = useRef(false);
  const openVisit = useCallback(
    (id: string) => {
      if (leaving.current) return;
      leaving.current = true;
      onVisit(id);
    },
    [onVisit],
  );
  return (
    <View style={styles.screen}>
      <OpenVisitsList state={state} offset={offset} leaving={leaving}>
        <View style={styles.back}>
          <Button kind="link" label={`‹ ${t.notifications.openVisits.title}`} onPress={onBack} />
        </View>
        <Heading>{dateRange(date, date, locale)}</Heading>
        {!!salonName && <Text style={styles.salon}>{salonName}</Text>}
        {left > 0 && (
          <Text role="status" accessibilityLiveRegion="polite" style={styles.hint}>
            {fill(w.left[pluralForm(locale, left)], { n: String(left) })}
          </Text>
        )}
        <OpenVisitsFailure state={state} t={t} incomplete={incomplete} />
        {showStaff && byStaff.size > 1 && (
          <View role="radiogroup" accessibilityLabel={w.filter} style={styles.chips}>
            <FilterChip
              role="radio"
              label={`${w.all} ${count}`}
              checked={picked === null}
              onPress={() => onStaff(null)}
            />
            {Array.from(byStaff, ([name, number]) => (
              <FilterChip
                key={name}
                role="radio"
                label={`${name} ${number}`}
                checked={picked === name}
                onPress={() => onStaff(name)}
              />
            ))}
          </View>
        )}
        {visits.length > 0 && (
          <View role="list" style={styles.card}>
            {visits.map((visit, i) => (
              <VisitRow
                key={visit.appointmentId}
                visit={visit}
                client={visit.customerName?.trim() || t.day.walkIn}
                staff={showStaff ? visit.staffName : undefined}
                stacked={stacked}
                divided={i > 0}
                onVisit={openVisit}
              />
            ))}
          </View>
        )}
        {state.loading && loaded.length < count ? (
          <LoadingSkeleton label={t.loading} />
        ) : loaded.length < count && !state.failure && !incomplete ? (
          <Text style={styles.hint}>
            {fill(w.capped, { n: String(loaded.length), total: String(count) })}
          </Text>
        ) : null}
      </OpenVisitsList>
      {onQueue && visits.length > 0 && (
        <View style={styles.footer}>
          <Button
            label={w.queue}
            onPress={() => {
              if (leaving.current) return;
              leaving.current = true;
              onQueue(visits);
            }}
          />
        </View>
      )}
    </View>
  );
}

const VisitRow = memo(function VisitRow({
  visit,
  client,
  staff,
  stacked,
  divided,
  onVisit,
}: {
  visit: OpenVisit;
  client: string;
  staff?: string;
  stacked: boolean;
  divided: boolean;
  onVisit: (id: string) => void;
}) {
  return (
    <View role="listitem" style={divided && styles.divided}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[clockText(visit.time), client, visit.serviceName, staff]
          .filter(Boolean)
          .join(', ')}
        onPress={() => onVisit(visit.appointmentId)}
        style={({ pressed }) => [
          styles.row,
          stacked && styles.stacked,
          pressed && { opacity: 0.7 },
        ]}
      >
        <Text style={styles.time}>{clockText(visit.time)}</Text>
        <View style={stacked ? styles.stackedWords : styles.words}>
          <Text style={styles.client}>{client}</Text>
          <Text style={styles.details}>
            {[visit.serviceName, staff].filter(Boolean).join(' · ')}
          </Text>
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

/** «‹ 14 декабря», «Визит 1 из 24» and whose visit it is, above the visit being settled. */
export function OpenVisitsStep({
  visit,
  step,
  total,
  t,
  locale,
  onBack,
}: {
  visit: OpenVisit;
  step: number;
  total: number;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
}) {
  return (
    <View style={styles.step}>
      <Button
        kind="link"
        compact
        label={`‹ ${dateRange(visit.date, visit.date, locale)}`}
        onPress={onBack}
      />
      <Text testID="open-visits-step" accessibilityLiveRegion="polite" style={styles.stepText}>
        {fill(openVisitsWords[locale].step, { n: String(step), total: String(total) })}
      </Text>
      <Text style={styles.stepClient}>
        {[clockText(visit.time), visit.customerName?.trim() || t.day.walkIn].join(' · ')}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1 },
  back: { alignItems: 'flex-start' },
  salon: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 15 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  divided: { borderTopWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  stackedWords: { gap: 2 },
  time: { minWidth: 48, color: colors.ink, fontSize: 16, fontWeight: '700' },
  words: { flex: 1, minWidth: 0, gap: 2 },
  client: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  details: { color: colors.muted, fontSize: 15 },
  chevron: { color: colors.muted, fontSize: 20 },
  footer: { paddingHorizontal: 16, paddingVertical: 8 },
  step: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    paddingHorizontal: 16,
  },
  stepClient: { width: '100%', color: colors.ink, fontSize: 16, fontWeight: '700' },
  stepText: { color: colors.muted, fontSize: 15, fontWeight: '600' },
}));
