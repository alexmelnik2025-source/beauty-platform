import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, DaySummary, Locale } from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function DaySummaryPanel({
  api,
  salon,
  date,
  locale,
  currency,
  t,
  refresh,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  date: string;
  locale: Locale;
  currency: string;
  t: Dictionary;
  refresh: number;
}) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<DaySummary | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setReport(null);
    setError('');
    api
      .daySummary(salon.orgId, salon.locationId, date)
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
  }, [api, salon, date, open, refresh, attempt, t]);
  const money = (value: number) => formatPrice(value, currency, locale);
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="secondary"
        expanded={open}
        label={t.day.summary}
        onPress={() => setOpen(!open)}
      />
      {open &&
        (error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        ) : !report ? (
          <Text
            accessibilityRole="progressbar"
            accessibilityLabel={`${t.day.summary}: ${t.loading}`}
          >
            {t.loading}
          </Text>
        ) : (
          <>
            {report.staff.map((person) => (
              <View key={person.id} style={{ gap: 4 }}>
                <Text accessibilityRole="header" style={{ fontWeight: '700' }}>
                  {person.name}
                </Text>
                {person.services.map((s) => (
                  <Text key={s.id}>
                    {s.name} × {s.quantity} · {money(s.amountGrosze)}
                  </Text>
                ))}
                <Text>
                  {t.products.title} × {person.productsQuantity} · {money(person.productsGrosze)}
                </Text>
                <Text>{fill(t.day.tillTips, { amount: money(person.tipsGrosze) })}</Text>
                <Text>
                  {t.day.summaryTotal} · {money(person.totalGrosze)}
                </Text>
              </View>
            ))}
            <Text style={{ fontWeight: '700' }}>
              {report.scope === 'own' ? t.day.tillOwn : t.day.summaryTotal} ·{' '}
              {money(report.totalGrosze)}
            </Text>
            {report.payments.map((p) => (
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
            ))}
          </>
        ))}
    </View>
  );
}
