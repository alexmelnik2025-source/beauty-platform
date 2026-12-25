import { readDayMoney, type DayMoneyData } from '../rateStepsApi';
import { rateStepWords } from './rateStepWords';
import {
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Text, View } from 'react-native';
import type { BusinessApi, DayNet, DaySummary, Locale } from '../api';
import { formatPrice } from '../day';
import { readDayNet } from '../dayNet';
import { orderReceipts, productCommissionLabel, salonShare, staffPayments } from '../daySummary';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { BusinessNetworkContext, Button, colors, ErrorText, Pressable } from '../ui';
import { methodName, percentOf } from './dayNetWords';
import { DaySummaryMoney } from './DaySummaryMoney';
import { TillSummaryFooter } from './TillSummaryFooter';
import type { SalonChoice } from './SalonsScreen';

const noSubscription = () => () => {};

/** Another day, salon or role starts empty. Refreshing the same one keeps the last figures. */
export function DaySummaryPanel(props: ComponentProps<typeof DaySummaryReport>) {
  const { salon, date } = props;
  return (
    <DaySummaryReport
      key={[salon.orgId, salon.locationId, salon.role, date].join('/')}
      {...props}
    />
  );
}

function DaySummaryReport({
  api,
  salon,
  date,
  locale,
  currency,
  t,
  refresh,
  onVat,
  children,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  date: string;
  locale: Locale;
  currency: string;
  t: Dictionary;
  refresh: number;
  /** Opens the VAT settings (owner). */
  onVat?: () => void;
  children?: ReactNode;
}) {
  // The initial read also serves the first expansion. Reopening refreshes the receipts.
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  const [report, setReport] = useState<DayMoneyData | null>(null);
  const [net, setNet] = useState<DayNet | null>(null);
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    // Nobody but the owner may ask for VAT, purchase costs and the net.
    Promise.all([
      readDayMoney(api, salon, date),
      salon.role === 'owner' ? readDayNet(api, salon, date) : null,
    ])
      .then(([data, dayNet]) => {
        if (!active) return;
        setLoading(false);
        if (salon.role === 'staff' && data.scope !== 'own') setFailure(t.error.generic);
        else {
          setReport(data);
          setNet(dayNet);
          setFailure('');
        }
      })
      .catch((e) => {
        if (!active) return;
        setLoading(false);
        setFailure(errorText(e, t) || t.error.network);
      });
    return () => {
      active = false;
    };
  }, [api, salon, date, refresh, attempt, t]);
  // A dropped connection leaves the read waiting for the shared retry banner.
  const network = useContext(BusinessNetworkContext);
  const waiting = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    () => !!network?.snapshot()?.retry,
    () => false,
  );
  const error = report && loading && waiting ? t.error.network : report || !loading ? failure : '';
  const problem = error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button
        label={t.retry}
        a11yLabel={t.retry + ' · ' + t.day.summary}
        onPress={() => setAttempt((n) => n + 1)}
      />
    </>
  ) : null;
  const money = (value: number) => formatPrice(value, currency, locale);
  const share = report && salonShare(report);
  const paymentRows = (payments: DaySummary['payments']) =>
    payments.map((p) => (
      <Text key={p.method}>
        {net
          ? methodName(p.method, locale, t)
          : p.method === 'unknown'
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
        {report ? (
          <DaySummaryMoney
            report={report}
            date={date}
            locale={locale}
            money={money}
            problem={problem}
            net={net}
            onVat={onVat}
            t={t}
          />
        ) : (
          (problem ?? (
            <Text
              accessibilityRole="progressbar"
              accessibilityLabel={`${t.day.summary}: ${t.loading}`}
            >
              {t.loading}
            </Text>
          ))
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
                  person.productCommissionBase,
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
                          : percentOf(person.commissionPercent, person.commissionBase, locale)}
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
              {(report.staff.length !== 1 || orderReceipts(report) > 0) &&
                paymentRows(report.payments)}
              {!net && share != null && (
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
