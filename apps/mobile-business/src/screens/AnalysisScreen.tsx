import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { GOAL_MIN, GOAL_MAX, analysisView, returningText, type AnalysisVoice } from '../analysis';
import { ApiError, type BusinessApi, type Locale, type MonthlyGoal, type MyAnalysis } from '../api';
import { isScheduleDate, wrapAmount } from '../day';
import { errorText } from '../errors';
import { FormScrollView as ScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { useTabPage } from '../tabPage';
import { Button, Card, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { MonthlyGoalSection } from './MonthlyGoalSection';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function checkedGoal(goal: MonthlyGoal) {
  if (
    !Number.isSafeInteger(goal?.version) ||
    goal.version < 0 ||
    (goal.amountGrosze !== null &&
      (!Number.isSafeInteger(goal.amountGrosze) ||
        goal.amountGrosze < GOAL_MIN ||
        goal.amountGrosze > GOAL_MAX))
  ) {
    throw new Error('Invalid monthly goal');
  }
  return goal;
}

function validEarnings(period: MyAnalysis['current']) {
  return (
    typeof period?.from === 'string' &&
    isScheduleDate(period.from) &&
    typeof period.to === 'string' &&
    isScheduleDate(period.to) &&
    period.from <= period.to &&
    Number.isSafeInteger(period.totalGrosze) &&
    Number.isSafeInteger(period.tipsGrosze) &&
    (period.servicesGrosze === null || Number.isSafeInteger(period.servicesGrosze)) &&
    (period.productsGrosze === null || Number.isSafeInteger(period.productsGrosze))
  );
}

// Reject incomplete responses before rendering amounts or replacing the report after a conflict.
function checkedAnalysis(data: MyAnalysis) {
  if (
    typeof data?.currency !== 'string' ||
    !/^[a-z]{3}$/i.test(data.currency) ||
    typeof data.own !== 'boolean' ||
    ![data.current, data.previous, data.previousToDate].every(validEarnings) ||
    !Array.isArray(data.returning) ||
    !data.returning.every(
      (row) =>
        (row?.months === 3 || row?.months === 6) &&
        Number.isSafeInteger(row.clients) &&
        Number.isSafeInteger(row.returned) &&
        row.returned >= 0 &&
        row.returned <= row.clients &&
        (row.percent === null ||
          (row.clients > 0 &&
            Number.isInteger(row.percent) &&
            row.percent >= 0 &&
            row.percent <= 100)),
    ) ||
    new Set(data.returning.map((row) => row.months)).size !== data.returning.length
  ) {
    throw new Error('Invalid analysis');
  }
  checkedGoal(data.goal);
  return data;
}

/**
 * «Мой анализ» (owner 26.12.2026): what a specialist earned this month and how many clients come
 * back to them. Without `person` it is the signed-in specialist's own; owners and managers open
 * the same screen for anyone from the team in the reports. The server decides who may.
 */
export function AnalysisScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  person?: { id: string; name: string };
  /** The name of the screen to go back to. */
  back: string;
  onBack: () => void;
}) {
  const { api, t, locale, person, onBack } = props;
  const { orgId, locationId } = props.salon;
  const staffId = person?.id;
  const active = useTabPage();
  const [request, setRequest] = useState<{
    api: BusinessApi;
    orgId: string;
    locationId: string;
    staffId?: string;
    attempt: number;
  } | null>(null);
  const attempt = request?.attempt ?? 0;
  const [report, setData] = useState<MyAnalysis | null>(null);
  const [failure, setError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setRequest({ api, orgId, locationId, staffId, attempt });
    setData(null);
    setError(null);
    withNetworkTimeout(api.myAnalysis(orgId, locationId, staffId, signal), signal)
      .then(checkedAnalysis)
      .then(
        (result) => {
          if (!signal.aborted) setData(result);
        },
        (cause: unknown) => {
          if (!signal.aborted) setError(cause ?? new Error());
        },
      );
    return () => controller.abort();
  }, [api, orgId, locationId, staffId, attempt]);

  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack]);

  // The heading changes before the loading effect clears the previous report.
  const changing =
    request &&
    (request.api !== api ||
      request.orgId !== orgId ||
      request.locationId !== locationId ||
      request.staffId !== staffId);
  const data = changing ? null : report;
  const error = changing ? null : failure;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.back}>
        <Button kind="link" compact label={`‹ ${props.back}`} onPress={onBack} />
      </View>
      <Heading>{person?.name ?? t.analysis.open}</Heading>
      {error ? (
        <View style={styles.error}>
          <ErrorText>
            {error instanceof ApiError && error.status === 403
              ? t.analysis.denied
              : errorText(error, t) || t.error.network}
          </ErrorText>
          <Button
            kind="secondary"
            label={t.retry}
            onPress={() => setRequest(request && { ...request, attempt: attempt + 1 })}
          />
        </View>
      ) : data ? (
        <AnalysisCards data={data} t={t} locale={locale} voice={person ? 'person' : 'own'}>
          <MonthlyGoalSection
            data={data}
            t={t}
            locale={locale}
            save={(goal) =>
              withNetworkTimeout(api.setMonthlyGoal(orgId, locationId, goal)).then(checkedGoal)
            }
            reload={() =>
              withNetworkTimeout(api.myAnalysis(orgId, locationId, staffId)).then(checkedAnalysis)
            }
            onChange={setData}
          />
        </AnalysisCards>
      ) : (
        <LoadingCards label={t.loading} />
      )}
    </ScrollView>
  );
}

export function AnalysisCards({
  data,
  t,
  locale,
  voice,
  children,
}: {
  data: MyAnalysis;
  t: Dictionary;
  locale: Locale;
  voice: AnalysisVoice;
  /** The goal, at the end of the card with the sum it is compared with. */
  children?: ReactNode;
}) {
  const w = t.analysis;
  const view = analysisView(data, w, locale, voice);
  const [selectedMonths, setMonths] = useState(3);
  const share = data.returning.find((row) => row.months === selectedMonths) ?? data.returning[0];
  const months = share?.months ?? selectedMonths;
  const percent = share?.percent ?? null;
  return (
    <>
      <Card>
        <Text accessibilityRole="header" aria-level={2} style={styles.muted}>
          {view.title}
        </Text>
        <Text accessibilityLabel={view.total} style={styles.big}>
          {wrapAmount(view.total)}
        </Text>
        {view.comparison ? <Text style={styles.muted}>{view.comparison}</Text> : null}
        {view.note ? <Text style={styles.muted}>{view.note}</Text> : null}
        {view.bars.map((bar, index) => (
          <View key={index} style={styles.barBlock}>
            <Row {...bar} />
            <View aria-hidden style={styles.track}>
              <View
                style={[
                  styles.bar,
                  index > 0 && styles.before,
                  { width: `${Math.round(bar.share * 100)}%` },
                ]}
              />
            </View>
          </View>
        ))}
        {children}
      </Card>
      <Card>
        {view.parts.map((part, index) => (
          <View key={part.label} style={[styles.part, index > 0 && styles.divider]}>
            <Row {...part} />
          </View>
        ))}
      </Card>
      <Card>
        <Text accessibilityRole="header" aria-level={2} style={styles.title}>
          {w.returning}
        </Text>
        {share && (
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={w.returning}
            style={styles.switch}
          >
            {data.returning.map((row) => {
              const checked = row.months === months;
              const label = row.months === 3 ? w.within.three : w.within.six;
              return (
                <Pressable
                  key={row.months}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked }}
                  aria-checked={checked}
                  onPress={() => setMonths(row.months)}
                  style={[styles.option, checked && styles.chosen]}
                >
                  <Text style={[styles.optionText, checked && { color: colors.onAccent }]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <View accessibilityLiveRegion="polite">
          {percent === null ? (
            <Text style={styles.few}>{w.fewData}</Text>
          ) : (
            <>
              <Text style={styles.big}>{percent}%</Text>
              <Text style={styles.muted}>{returningText(percent, months, w, locale, voice)}</Text>
              <View aria-hidden style={[styles.track, styles.shareTrack]}>
                <View style={[styles.bar, { width: `${percent}%` }]} />
              </View>
            </>
          )}
        </View>
      </Card>
    </>
  );
}

/** A label and its value, read as one: the text of the bar below it too. */
function Row({ label, amount }: { label: string; amount: string }) {
  return (
    <View accessible role="group" accessibilityLabel={`${label} · ${amount}`} style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.amount}>{wrapAmount(amount)}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  back: { alignItems: 'flex-start', marginStart: -10 },
  error: { gap: 12 },
  muted: { fontSize: 15, lineHeight: 21, color: colors.muted },
  big: { fontSize: 40, fontWeight: '800', color: colors.ink, maxWidth: '100%' },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  few: { fontSize: 20, fontWeight: '700', color: colors.ink, paddingVertical: 12 },
  barBlock: { gap: 6, marginTop: 10 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: 12,
    rowGap: 2,
  },
  label: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  amount: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1, maxWidth: '100%' },
  track: { height: 12 },
  shareTrack: {
    backgroundColor: colors.line,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 14,
  },
  bar: {
    height: 12,
    backgroundColor: colors.accent,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
  },
  before: { backgroundColor: colors.paidBorder },
  part: { paddingVertical: 11 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  switch: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: colors.visitPaid,
    borderRadius: 14,
    padding: 4,
    marginTop: 8,
    marginBottom: 8,
  },
  option: {
    flexGrow: 1,
    flexBasis: 120,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chosen: { backgroundColor: colors.accent },
  optionText: { fontSize: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
}));
