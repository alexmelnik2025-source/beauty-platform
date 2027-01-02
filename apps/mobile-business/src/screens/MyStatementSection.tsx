import { plainLocale } from '../american';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type StaffStatement } from '../api';
import { wrapAmount } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { reportMoney } from '../reports';
import { Button, Card, colors } from '../ui';
import { percentOf } from './dayNetWords';
import { statementLabels } from './myStatementLabels';
import { themedStyles } from '../theme';

type Props = {
  api: BusinessApi;
  orgId: string;
  locationId: string;
  locale: Locale;
  t: Dictionary;
};

export function adjacentMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function MyStatementSection({ today, ...props }: Props & { today: string }) {
  const [month, setMonth] = useState(() => adjacentMonth(today.slice(0, 7), -1));
  const { t, locale } = props;
  const title = statementLabels[locale].title;
  const monthLabel = new Intl.DateTimeFormat(plainLocale(locale), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(month + '-01T00:00:00Z'));
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <View style={styles.navigation}>
        <Button
          kind="secondary"
          label="‹"
          a11yLabel={`${title}, ${t.day.previousMonth}`}
          onPress={() => setMonth((current) => adjacentMonth(current, -1))}
        />
        <Text accessibilityLiveRegion="polite" style={[{ color: colors.text }, styles.month]}>
          {monthLabel}
        </Text>
        <Button
          kind="secondary"
          label="›"
          a11yLabel={`${title}, ${t.day.nextMonth}`}
          onPress={() => setMonth((current) => adjacentMonth(current, 1))}
        />
      </View>
      <MonthlyStatement key={month} {...props} month={month} />
    </Card>
  );
}

function MonthlyStatement({ api, orgId, locationId, month, t, locale }: Props & { month: string }) {
  const [attempt, setAttempt] = useState(0);
  const [row, setRow] = useState<StaffStatement | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    setRow(null);
    api
      .myStatement(orgId, locationId, month, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result) setError(new ApiError(200, 'Missing staff statement'));
        else setRow(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause : new Error());
        }
      });
    return () => controller.abort();
  }, [api, orgId, locationId, month, attempt]);

  return (
    <StatementResult
      month={month}
      row={row}
      error={error}
      locale={locale}
      t={t}
      retry={() => setAttempt((n) => n + 1)}
    />
  );
}

function validStatement(row: StaffStatement, month?: string) {
  const validBase = (base: StaffStatement['commissionBase']) =>
    base === undefined || base === 'net' || base === 'mixed';
  return (
    (month === undefined || row.month === month) &&
    typeof row.currency === 'string' &&
    /^[A-Za-z]{3}$/.test(row.currency) &&
    Number.isSafeInteger(row.visits) &&
    row.visits >= 0 &&
    [
      row.revenueGrosze,
      row.commissionGrosze,
      row.productsGrosze,
      row.productCommissionGrosze,
      row.tipsGrosze,
      row.payoutGrosze,
    ].every(Number.isSafeInteger) &&
    (row.commissionPercent === null || Number.isFinite(row.commissionPercent)) &&
    Number.isFinite(row.productCommissionPercent) &&
    validBase(row.commissionBase) &&
    validBase(row.productCommissionBase)
  );
}

export function StatementResult({
  month,
  row,
  error,
  locale,
  t,
  retry,
}: Pick<Props, 'locale' | 't'> & {
  month?: string;
  row: StaffStatement | null;
  error: Error | null;
  retry: () => void;
}) {
  const labels = statementLabels[locale];
  if (error || (row && !validStatement(row, month)))
    return (
      <View style={styles.feedback}>
        <Text style={{ color: colors.text }} accessibilityRole="alert">
          {error instanceof ApiError && error.status === 403
            ? labels.denied
            : error
              ? errorText(error, t) || t.error.network
              : t.error.generic}
        </Text>
        <Button
          kind="link"
          label={t.retry}
          a11yLabel={`${labels.title}, ${t.retry}`}
          onPress={retry}
        />
      </View>
    );
  if (!row)
    return (
      <Text style={{ color: colors.text }} role="status">
        {t.loading}
      </Text>
    );
  if (!row.visits && !row.productsGrosze && !row.payoutGrosze)
    return (
      <Text style={{ color: colors.text }} role="status">
        {labels.empty}
      </Text>
    );
  const money = reportMoney(row.currency, locale);
  const percentLabel = (label: string, percent: number, base: StaffStatement['commissionBase']) => {
    if (!base) return fill(label, { percent: percent.toLocaleString(plainLocale(locale)) });
    const text = percentOf(percent, base, locale);
    return label.replace(' ({percent}%)', text ? ` (${text})` : '');
  };
  const payout = money(row.payoutGrosze);
  const lines = [
    [labels.visits, String(row.visits)],
    [labels.revenue, money(row.revenueGrosze)],
    [
      row.commissionPercent === null
        ? labels.commission
        : percentLabel(labels.commissionPercent, row.commissionPercent, row.commissionBase),
      money(row.commissionGrosze),
    ],
    [labels.products, money(row.productsGrosze)],
    ...(row.productsGrosze
      ? [
          [
            percentLabel(
              labels.productCommission,
              row.productCommissionPercent,
              row.productCommissionBase,
            ),
            money(row.productCommissionGrosze),
          ],
        ]
      : []),
    [labels.tips, money(row.tipsGrosze)],
  ];
  return (
    <View style={styles.details}>
      <Text accessibilityLabel={labels.payout + ' · ' + payout} style={styles.payout}>
        {labels.payout} · {wrapAmount(payout)}
      </Text>
      {lines.map(([label, amount = '']) => (
        <View
          key={label}
          accessible
          accessibilityLabel={label + ' · ' + amount}
          style={styles.line}
        >
          <Text style={styles.label}>{label}</Text>
          <Text style={[{ color: colors.text }, styles.amount]}>{wrapAmount(amount)}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  navigation: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  month: { flex: 1, textAlign: 'center', fontWeight: '600' },
  payout: { fontSize: 24, fontWeight: '700', color: colors.ink },
  details: { gap: 6 },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  amount: { maxWidth: '100%', flexShrink: 1 },
  label: { color: colors.muted, flexShrink: 1 },
  feedback: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
}));
