import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { clockText } from '../american';
import { ApiError, type BusinessApi, type DailyReport, type Locale } from '../api';
import { planPercent, validReport } from '../dailyReport';
import { dayTitle, formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { themedStyles } from '../theme';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { DailyReportSettingsScreen } from './DailyReportSettingsScreen';
import { dailyReportWords } from './dailyReportWords';
import { counted, dayReportWords } from './dayReportWords';
import { LoadingSkeleton, withNetworkTimeout } from './HistoryScreen';
import { reportCount } from './reportLabels';
import { useBackButton } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { SettlementScreen } from './SettlementScreen';

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  date: string;
  timeZone: string;
  onBack: () => void;
  onVisit: (id: string) => void;
};

/** What the evening notification opens: the day in a few numbers and what is left to do. */
export function DailyReportScreen(props: Props) {
  const { api, t, locale, salon, date, onBack, onVisit } = props;
  const w = dailyReportWords[locale];
  const [report, setReport] = useState<DailyReport | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState<'till' | 'settings' | null>(null);
  useBackButton(onBack, !opened);

  useEffect(() => {
    if (opened) return;
    const controller = screenRead(() => setAttempt((n) => n + 1));
    setFailure(null);
    withNetworkTimeout(
      api.dailyReport(salon.orgId, salon.locationId, date, controller.signal),
      controller.signal,
    )
      .then((next) => {
        if (controller.signal.aborted) return;
        if (!validReport(next)) throw new Error('Invalid daily report');
        setReport(next);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause });
      });
    return () => controller.abort();
  }, [api, salon, date, attempt, opened]);

  if (opened === 'till')
    return (
      <SettlementScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        date={date}
        timeZone={props.timeZone}
        onBack={() => setOpened(null)}
      />
    );
  if (opened === 'settings')
    return (
      <DailyReportSettingsScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        backLabel={w.title}
        onBack={() => setOpened(null)}
      />
    );

  const denied = failure?.cause instanceof ApiError && failure.cause.status === 403;
  return (
    <ScrollView contentContainerStyle={s.screen} testID="daily-report">
      <View style={s.back}>
        <Button kind="link" label={`‹ ${t.notifications.title}`} onPress={onBack} />
      </View>
      <Heading>{dayTitle(date, locale)}</Heading>
      {failure ? (
        denied ? (
          <Text role="status" style={s.hint}>
            {w.noAccess}
          </Text>
        ) : (
          <>
            <ErrorText>{errorText(failure.cause, t) || t.error.network}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        )
      ) : null}
      {denied ? null : report ? (
        <>
          <ReportContent
            report={report}
            locale={locale}
            onVisit={onVisit}
            onTill={salon.role === 'staff' ? undefined : () => setOpened('till')}
          />
          <Button
            kind="link"
            label={t.navigation.settings}
            a11yLabel={`${w.title}: ${t.navigation.settings}`}
            onPress={() => setOpened('settings')}
          />
        </>
      ) : failure ? null : (
        <LoadingSkeleton label={t.loading} />
      )}
    </ScrollView>
  );
}

function ReportContent(props: {
  report: DailyReport;
  locale: Locale;
  onVisit: (id: string) => void;
  onTill?: () => void;
}) {
  const { report, locale } = props;
  const w = dailyReportWords[locale];
  const { money, visits, products, unclosed, till, tomorrow } = report;
  const amount = (value: number) => formatPrice(value, report.currency, locale);
  const plan = money ? planPercent(money) : null;
  const facts: FactProps[] = [];
  if (visits)
    facts.push({
      label: w.visits,
      hint: [
        fill(w.finished, { n: String(visits.completed) }),
        fill(w.noShows, { n: String(visits.noShow) }),
      ].join(' · '),
      value: fill(w.outOf, { n: String(visits.completed), total: String(visits.total) }),
    });
  if (products)
    facts.push({
      label: dayReportWords[locale].products,
      hint: counted(products.quantity, 'productForms', locale),
      value: amount(products.totalGrosze),
    });
  if (visits) facts.push({ label: w.cancelled, value: String(visits.cancelled) });

  const todo: FactProps[] = [];
  if (unclosed?.total) {
    const label = fill(w.unclosed, { n: String(unclosed.total) });
    const rows = unclosed.visits.map((visit) => ({
      who: [visit.staffName, clockText(visit.time)].filter(Boolean).join(', '),
      open: () => props.onVisit(visit.appointmentId),
    }));
    const only = rows.length === 1 && unclosed.total === 1 ? rows[0]! : null;
    todo.push(only ? { label, hint: only.who, action: w.settle, onPress: only.open } : { label });
    if (!only)
      for (const row of rows) todo.push({ label: row.who, action: w.settle, onPress: row.open });
  }
  if (till && !till.closed)
    todo.push({
      label: w.till,
      ...(props.onTill && { action: w.closeTill, onPress: props.onTill }),
    });

  return (
    <>
      {money ? (
        <View style={s.tiles}>
          <Tile label={w.earned} value={amount(money.revenueGrosze)} />
          {plan === null ? null : <Tile label={w.plan} value={`${plan}%`} />}
          <Tile label={w.busy} value={`${money.occupancyPercent}%`} />
        </View>
      ) : null}
      <Facts rows={facts} />
      <Facts title={w.todo} rows={todo} />
      {tomorrow ? (
        <Facts
          title={w.tomorrow}
          rows={[
            {
              label: reportCount(locale, 'visits', tomorrow.visits),
              value: `${w.busy}: ${tomorrow.occupancyPercent}%`,
            },
          ]}
        />
      ) : null}
      {money || products ? <Text style={s.hint}>{w.rights}</Text> : null}
    </>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={s.tile}>
      <Text style={s.hint}>{label}</Text>
      <Text style={s.number}>{value}</Text>
    </View>
  );
}

type FactProps = {
  label: string;
  hint?: string;
  value?: string;
  action?: string;
  onPress?: () => void;
};

function Facts({ title, rows }: { title?: string; rows: FactProps[] }) {
  if (!rows.length) return null;
  return (
    <>
      {title ? (
        <Text role="heading" aria-level={2} style={s.title}>
          {title}
        </Text>
      ) : null}
      <Card>
        <View>
          {rows.map((row, i) => (
            <Fact key={i} {...row} first={i === 0} />
          ))}
        </View>
      </Card>
    </>
  );
}

function Fact({ label, hint, value, action, onPress, first }: FactProps & { first: boolean }) {
  const style = [s.row, !first && s.line];
  const content: ReactNode = (
    <>
      <View style={s.words}>
        <Text style={s.label}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Text style={s.value}>{action ? `${action} ›` : value}</Text>
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[`${action}: ${label}`, hint].filter(Boolean).join(', ')}
      onPress={onPress}
      style={style}
    >
      {content}
    </Pressable>
  ) : (
    <View style={style}>{content}</View>
  );
}

const s = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  back: { flexDirection: 'row' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    flexBasis: 88,
    gap: 2,
    padding: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
  },
  number: { fontSize: 18, fontWeight: '700', color: colors.ink },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    rowGap: 4,
    minHeight: 48,
    paddingVertical: 10,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 2 },
  label: { fontSize: 16, fontWeight: '700', color: colors.ink },
  value: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  hint: { fontSize: 14, color: colors.muted },
}));
