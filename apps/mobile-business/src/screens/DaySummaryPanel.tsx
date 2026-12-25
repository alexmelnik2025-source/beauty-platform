import { readDayMoney, type DayMoneyData } from '../rateStepsApi';
import { rateStepWords } from './rateStepWords';
import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, DaySummary, Locale } from '../api';
import { formatPrice } from '../day';
import { productCommissionLabel, salonShare, staffPayments } from '../daySummary';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { DaySummaryMoney } from './DaySummaryMoney';
import { TillSummaryFooter } from './TillSummaryFooter';
import type { SalonChoice } from './SalonsScreen';

export function DaySummaryPanel({
  api,
  salon,
  date,
  locale,
  currency,
  t,
  refresh,
  children,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  date: string;
  locale: Locale;
  currency: string;
  t: Dictionary;
  refresh: number;
  children?: ReactNode;
}) {
  // The initial read also serves the first expansion. Reopening refreshes the receipts.
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  const [report, setReport] = useState<DayMoneyData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setReport(null);
    setError('');
    readDayMoney(api, salon, date)
      .then((data) => {
        if (!active) return;
        if (salon.role === 'staff' && data.scope !== 'own') setError(t.error.generic);
        else setReport(data);
      })
      .catch((e) => {
        if (active) setError(errorText(e, t));
      });
    return () => {
      active = false;
    };
  }, [api, salon, date, refresh, attempt, t]);
  const money = (value: number) => formatPrice(value, currency, locale);
  const share = report && salonShare(report);
  const paymentRows = (payments: DaySummary['payments']) =>
    payments.map((p) => (
      <Text key={p.method}>
        {p.method === 'unknown'
          ? t.reports.paymentsUnknown
          : p.method === 'voucher'
            ? t.day.voucher
            : p.method === 'bonus'
              ? t.day.bonusTender
              : t.visit.paymentMethods[p.method]}{' '}
        · {money(p.amountGrosze)}
      </Text>
    ));
  return (
    <View style={{ gap: 8 }}>
      <View testID="day-money" style={{ gap: 10 }}>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              label={t.retry}
              a11yLabel={t.retry + ' · ' + t.day.summary}
              onPress={() => setAttempt((n) => n + 1)}
            />
          </>
        ) : !report ? (
          <Text
            accessibilityRole="progressbar"
            accessibilityLabel={`${t.day.summary}: ${t.loading}`}
          >
            {t.loading}
          </Text>
        ) : (
          <DaySummaryMoney report={report} date={date} locale={locale} money={money} />
        )}
      </View>
      {children}
      {salon.role !== 'staff' && (
        <View style={{ backgroundColor: colors.card, borderRadius: 14, paddingHorizontal: 14 }}>
          <Pressable
            accessibilityRole="button"
            aria-expanded={!!open}
            accessibilityLabel={t.day.summary}
            onPress={() => {
              setOpen(!open);
              if (open === false) setAttempt((n) => n + 1);
            }}
            style={{
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ fontWeight: '700', fontSize: 18, flexShrink: 1 }}>
              {t.reports.details}
            </Text>
            <Text aria-hidden style={{ color: colors.muted, fontSize: 18 }}>
              {open ? '⌃' : '⌄'}
            </Text>
          </Pressable>
          {open && report?.scope === 'location' && (
            <>
              {report.staff.map((person) => {
                const productLabel = productCommissionLabel(
                  person.productCommissionPercent,
                  locale,
                  t,
                );
                return (
                  <View
                    key={person.id}
                    style={{ gap: 6, backgroundColor: colors.card, borderRadius: 16, padding: 14 }}
                  >
                    <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
                      {person.name}
                    </Text>
                    {person.services.map((s) => (
                      <Text key={s.id}>
                        {s.name} × {s.quantity} · {money(s.amountGrosze)}
                      </Text>
                    ))}
                    <Text>
                      {t.products.title} × {person.productsQuantity} ·{' '}
                      {money(person.productsGrosze)}
                    </Text>
                    {paymentRows(staffPayments(report, person))}
                    <Text>{fill(t.day.tillTips, { amount: money(person.tipsGrosze) })}</Text>
                    <Text>
                      {t.day.summaryTotal} · {money(person.totalGrosze)}
                    </Text>
                    {person.commissionGrosze != null && (
                      <Text>
                        {t.day.summaryCommission} (
                        {person.commissionPercent == null
                          ? t.reports.commissionNone
                          : person.commissionPercent.toLocaleString(locale) + '%'}
                        ) · {money(person.commissionGrosze - (person.monthTopUpGrosze ?? 0))}
                      </Text>
                    )}
                    {!!person.monthTopUpGrosze && (
                      <Text>
                        {rateStepWords[locale].topUp} · {money(person.monthTopUpGrosze)}
                      </Text>
                    )}
                    {productLabel && (
                      <Text>
                        {productLabel} · {money(person.productCommissionGrosze)}
                      </Text>
                    )}
                    {person.payoutGrosze != null && (
                      <Text style={{ fontWeight: '700' }}>
                        {t.day.summaryPayout} · {money(person.payoutGrosze)}
                      </Text>
                    )}
                  </View>
                );
              })}
              <Text style={{ fontWeight: '700' }}>
                {t.day.summaryTotal} · {money(report.totalGrosze)}
              </Text>
              {report.staff.length !== 1 && paymentRows(report.payments)}
              {share != null && (
                <Text style={{ fontWeight: '700' }}>
                  {t.day.summaryOwnerShare} · {money(share)}
                </Text>
              )}
              <TillSummaryFooter salon={salon} date={date} />
            </>
          )}
        </View>
      )}
    </View>
  );
}
