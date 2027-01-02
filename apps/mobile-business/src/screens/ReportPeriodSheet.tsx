import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import type { Dictionary } from '../i18n';
import {
  isReportRange,
  pickReportDay,
  reportYears,
  yearRange,
  type DraftRange,
  type RangeSide,
} from '../reportCalendar';
import type { ReportPeriod } from '../reports';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { monthStart } from '../week';
import { ClientFiltersSheet } from './ClientFiltersSheet';
import { withNetworkTimeout } from './HistoryScreen';
import { ReportCalendar } from './ReportCalendar';
import { reportLabels } from './reportLabels';
import { ReportPeriodForm } from './ReportPeriodForm';
import { reportPeriodWords } from './reportPeriodWords';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Range = { from: string; to: string };

/** The bottom sheet of «Отчёты»: a calendar for any days, or one of the salon's years. */
export function ReportPeriodSheet({
  api,
  salon,
  timeZone,
  today,
  locale,
  t,
  open,
  range,
  period,
  onRange,
  onPreset,
  onClose,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  timeZone: string;
  today: string;
  locale: Locale;
  t: Dictionary;
  /** What was tapped: one of the two dates, or «Год». */
  open: RangeSide | 'year';
  range: Range;
  /** What the report shows now: a ready-made period is black, a chosen year has the tick. */
  period: ReportPeriod;
  onRange: (range: Range) => void;
  onPreset: (period: 'lastMonth' | 'last30' | 'year') => void;
  onClose: () => void;
}) {
  const r = t.reports;
  const w = reportPeriodWords[locale];
  const [year, setYear] = useState(open === 'year');
  const [draft, setDraft] = useState<DraftRange>(range);
  const [active, setActive] = useState<RangeSide | null>(open === 'year' ? null : open);
  const [month, setMonth] = useState(() => monthStart(open === 'from' ? range.from : range.to));
  const ready = isReportRange(draft);
  // Other days are being picked: the ready-made period is no longer what is chosen.
  const preset = draft.from === range.from && draft.to === range.to ? period : null;

  if (year)
    return (
      <ClientFiltersSheet
        title={w.yearTitle}
        testID="report-years"
        closeLabel={t.visit.close}
        onClose={onClose}
      >
        <Years
          {...{ api, salon, timeZone, today, locale, t }}
          selected={period === 'custom' || period === 'year' ? range : null}
          onYear={(year) => (year.to === today ? onPreset('year') : onRange(year))}
        />
      </ClientFiltersSheet>
    );

  return (
    <ClientFiltersSheet
      title={reportLabels[locale].period}
      hideTitle
      testID="report-period"
      closeLabel={t.visit.close}
      onClose={onClose}
    >
      <ReportPeriodForm
        range={draft}
        active={active}
        today={today}
        locale={locale}
        t={t}
        onPress={(side) => {
          setActive(side);
          const date = draft[side];
          if (date) setMonth(monthStart(date));
        }}
      />
      <ReportCalendar
        month={month}
        range={draft}
        locale={locale}
        t={t}
        onMonth={setMonth}
        onPick={(day) => {
          const next = pickReportDay(draft, active, day);
          setDraft(next.draft);
          setActive(next.active);
        }}
      />
      {draft.from && draft.to && !ready ? <ErrorText>{r.badRange}</ErrorText> : null}
      <View style={styles.pills}>
        {(['lastMonth', 'last30', 'year'] as const).map((id) => (
          <Pressable
            key={id}
            testID={'report-pill-' + id}
            accessibilityRole="button"
            accessibilityLabel={r[id]}
            accessibilityState={id === 'year' ? undefined : { selected: id === preset }}
            onPress={() => (id === 'year' ? setYear(true) : onPreset(id))}
            style={[styles.pill, id === preset && styles.picked]}
          >
            <Text style={[styles.pillText, id === preset && { color: colors.onAccent }]}>
              {r[id]}
            </Text>
          </Pressable>
        ))}
      </View>
      {ready && <Button label={r.showReport} onPress={() => onRange(draft)} />}
    </ClientFiltersSheet>
  );
}

function Years({
  api,
  salon,
  timeZone,
  today,
  locale,
  t,
  selected,
  onYear,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  timeZone: string;
  today: string;
  locale: Locale;
  t: Dictionary;
  selected: Range | null;
  onYear: (range: Range) => void;
}) {
  const w = reportPeriodWords[locale];
  const { orgId, locationId } = salon;
  const [since, setSince] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState('loading');
    withNetworkTimeout(api.location(orgId, locationId, signal), signal).then(
      (location) => {
        if (signal.aborted) return;
        const known = Number.isFinite(Date.parse(location?.createdAt));
        // An answer without the date: this year and the one before it.
        setSince(known ? location.createdAt : `${Number(today.slice(0, 4)) - 1}-07-01T00:00:00Z`);
        setState('ready');
      },
      () => {
        if (!signal.aborted) setState('failed');
      },
    );
    return () => controller.abort();
  }, [api, orgId, locationId, today, attempt]);
  return (
    <View>
      {reportYears(today, since, timeZone).map((year, i) => {
        const range = yearRange(year, today);
        const on = selected?.from === range.from && selected.to === range.to;
        const details = i === 0 ? w.currentYear : w.wholeYear;
        return (
          <Pressable
            key={year}
            accessibilityRole="button"
            accessibilityLabel={`${year}, ${details}`}
            accessibilityState={{ selected: on }}
            onPress={() => onYear(range)}
            style={({ pressed }) => [styles.year, pressed && { opacity: 0.6 }]}
          >
            <View style={styles.words}>
              <Text style={styles.yearText}>{year}</Text>
              <Text style={styles.details}>{details}</Text>
            </View>
            {on && (
              <Text aria-hidden style={styles.yearText}>
                ✓
              </Text>
            )}
          </Pressable>
        );
      })}
      {state === 'loading' && <Text style={[styles.details, styles.year]}>{t.loading}</Text>}
      {state === 'failed' && (
        <View style={styles.failed}>
          <ErrorText>{w.yearsError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={retry} />
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    maxWidth: '100%',
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  picked: { backgroundColor: colors.accent, borderColor: colors.accent },
  pillText: { color: colors.ink, fontSize: 14, fontWeight: '600', textAlign: 'center' },
  year: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  yearText: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  details: { color: colors.muted, fontSize: 15 },
  failed: { gap: 8, paddingTop: 10, borderTopWidth: 1, borderColor: colors.line },
}));
