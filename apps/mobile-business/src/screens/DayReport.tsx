import { intlLocale } from '../american';
import {
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Text, View, type ScrollViewProps } from 'react-native';
import type { BusinessApi, Locale } from '../api';
import { amountDigits, dayTitle } from '../day';
import {
  readDayReport,
  reportCounts,
  type DayReport as Report,
  type ReportPerson,
} from '../dayReport';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { moneyLocale } from '../money';
import { monthDay } from '../settleWindow';
import { BusinessNetworkContext, Button, ErrorText } from '../ui';
import { calendarHeaderWords } from './calendarHeaderWords';
import { PersonDay, SaleDay, SalonDay, TeamDay, type Shared } from './DayReportScreens';
import { counted, dayReportWords } from './dayReportWords';
import { DaySummaryScreen } from './DaySummaryScreen';
import type { SalonChoice } from './SalonsScreen';
import { colors } from '../colors';

const noSubscription = () => () => {};

type Props = {
  api: BusinessApi;
  salon: SalonChoice;
  date: string;
  locale: Locale;
  t: Dictionary;
  refresh: number;
  /** Whether this member may see the money of this day. */
  enabled: boolean;
  /** A visit opened from here covers the report. */
  hidden: boolean;
  refreshProps: ScrollViewProps;
  onBack: () => void;
  /** Opens the VAT settings (owner). */
  onVat?: () => void;
  onVisit: (id: string) => void;
  /** The rest of the day: tips and notes, what is still ahead, the till. */
  children?: ReactNode;
};

/** Another day, salon or role starts empty. Refreshing the same one keeps the last figures. */
export function DayReport(props: Props) {
  const { salon, date } = props;
  return (
    <DayReportSteps key={[salon.orgId, salon.locationId, salon.role, date].join('/')} {...props} />
  );
}

type Step = { kind: 'team' } | { kind: 'person'; id: string } | { kind: 'sale' };

/** The day of the salon → the specialists → one of them or the sales. Back returns one step. */
function DayReportSteps({
  api,
  salon,
  date,
  locale,
  t,
  refresh,
  enabled,
  hidden,
  refreshProps,
  onBack,
  onVat,
  onVisit,
  children,
}: Props) {
  const { report, problem } = useReport({ api, salon, date, t, refresh, enabled });
  const [step, setStep] = useState<Step | null>(null);
  const money = useMemo(
    () => (amount: number) =>
      !Number.isFinite(amount)
        ? '—'
        : new Intl.NumberFormat(moneyLocale(salon.currency, intlLocale(locale)), {
            style: 'currency',
            currency: salon.currency,
            ...amountDigits(amount),
          }).format(amount / 100),
    [salon.currency, locale],
  );
  const shared: Shared = { locale, money, t };
  const w = dayReportWords[locale];
  const day = monthDay(date, locale);
  const own = report?.scope === 'own';
  // Somebody whose only visit has just been undone is no longer in the report.
  const person =
    step?.kind === 'person' ? report?.staff.find((row) => row.id === step.id) : undefined;
  const sale = step?.kind === 'sale' ? report?.sale : undefined;
  const team = !!step && !!report && !own;
  const personText = (row: ReportPerson) =>
    [
      reportCounts(row, locale),
      row.settled != null &&
        (row.settled
          ? t.accounting.done + (row.settledAt ? ' ' + fill(w.at, { time: row.settledAt }) : '')
          : t.accounting.pending),
    ]
      .filter(Boolean)
      .join(' · ');
  const mine = own && report.staff.length === 1 ? report.staff[0] : undefined;

  return (
    <>
      <DaySummaryScreen
        back={calendarHeaderWords[locale].back}
        title={day}
        spokenTitle={calendarHeaderWords[locale].title + ', ' + dayTitle(date, locale)}
        subtitle={mine && personText(mine)}
        hidden={hidden || team}
        onBack={onBack}
        refreshProps={refreshProps}
      >
        {enabled && (
          <View testID="day-money" style={{ gap: 12 }}>
            {problem}
            {!report
              ? !problem && (
                  <Text
                    style={{ color: colors.text }}
                    accessibilityRole="progressbar"
                    accessibilityLabel={`${t.day.summary}: ${t.loading}`}
                  >
                    {t.loading}
                  </Text>
                )
              : null}
            {report && !own && (
              <SalonDay
                {...shared}
                report={report}
                onTeam={() => setStep({ kind: 'team' })}
                onVat={onVat}
              />
            )}
            {own && !report.staff.length && (
              <Text style={{ color: colors.text }}>{t.accounting.empty}</Text>
            )}
            {own &&
              report.staff.map((row) => (
                <View key={row.id} style={{ gap: 12 }}>
                  {!mine && (
                    <Text style={{ color: colors.text }} accessibilityRole="header">
                      {row.name + ' · ' + personText(row)}
                    </Text>
                  )}
                  <PersonDay {...shared} own person={row} onVisit={onVisit} />
                </View>
              ))}
          </View>
        )}
        {children}
      </DaySummaryScreen>
      {team && (
        <DaySummaryScreen
          testID="day-team"
          back={day}
          title={w.team}
          subtitle={reportCounts(report, locale)}
          hidden={hidden || !!person || !!sale}
          onBack={() => setStep(null)}
          refreshProps={refreshProps}
        >
          {problem}
          <TeamDay
            {...shared}
            report={report}
            onPerson={(id) => setStep({ kind: 'person', id })}
            onSale={() => setStep({ kind: 'sale' })}
          />
        </DaySummaryScreen>
      )}
      {team && (person || sale) && (
        <DaySummaryScreen
          testID={person ? 'day-person' : 'day-sale'}
          back={w.team}
          title={person ? person.name : w.sale}
          subtitle={
            person
              ? personText(person)
              : [sale?.quantity && counted(sale.quantity, 'productForms', locale), day]
                  .filter(Boolean)
                  .join(' · ')
          }
          hidden={hidden}
          onBack={() => setStep({ kind: 'team' })}
          refreshProps={refreshProps}
        >
          {problem}
          {person && <PersonDay {...shared} own={false} person={person} onVisit={onVisit} />}
          {sale && <SaleDay {...shared} sale={sale} onVisit={onVisit} />}
        </DaySummaryScreen>
      )}
    </>
  );
}

function validPayments(payments: Report['payments']) {
  return (
    Array.isArray(payments) &&
    payments.every((p) => typeof p?.method === 'string' && Number.isFinite(p.amountGrosze))
  );
}

// Reject broken totals before replacing a previous report. Older servers omit visit details.
function readable(report: Report) {
  return (
    (report?.scope === 'own' || report?.scope === 'location') &&
    Number.isFinite(report.revenueGrosze) &&
    validPayments(report.payments) &&
    (!report.net || validPayments(report.net.payments)) &&
    Array.isArray(report.staff) &&
    report.staff.every((person) => person?.id && typeof person.name === 'string') &&
    [...report.staff, ...(report.sale ? [report.sale] : [])].every(
      (part) =>
        (part.payments == null || validPayments(part.payments)) &&
        (part.rows == null || (Array.isArray(part.rows) && part.rows.every((row) => row?.id))),
    )
  );
}

function useReport({
  api,
  salon,
  date,
  t,
  refresh,
  enabled,
}: Pick<Props, 'api' | 'salon' | 'date' | 't' | 'refresh' | 'enabled'>) {
  const [report, setReport] = useState<Report | null>(null);
  const [failure, setFailure] = useState<((words: Dictionary) => string) | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    readDayReport(api, salon, date)
      .then((data) => {
        if (!active) return;
        setLoading(false);
        if (!readable(data) || (salon.role === 'staff' && data.scope !== 'own'))
          setFailure(() => (words: Dictionary) => words.error.generic);
        else {
          setReport(data);
          setFailure(null);
        }
      })
      .catch((e) => {
        if (!active) return;
        setLoading(false);
        setFailure(() => (words: Dictionary) => errorText(e, words) || words.error.network);
      });
    return () => {
      active = false;
    };
  }, [api, salon, date, refresh, attempt, enabled]);
  // A dropped connection leaves the read waiting for the shared retry banner.
  const network = useContext(BusinessNetworkContext);
  const waiting = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    () => !!network?.snapshot()?.retry,
    () => false,
  );
  const error =
    report && loading && waiting ? t.error.network : report || !loading ? failure?.(t) : '';
  const problem = error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button
        label={t.retry}
        a11yLabel={t.retry + ' · ' + t.day.summary}
        disabled={loading && !waiting}
        onPress={() => {
          if (loading) network?.snapshot()?.retry?.();
          else setAttempt((n) => n + 1);
        }}
      />
    </>
  ) : null;
  return { report: enabled ? report : null, problem: enabled ? problem : null };
}
