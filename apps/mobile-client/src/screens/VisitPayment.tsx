import type { ReactNode } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import type { ClientAppointment, Locale, VisitCoupons } from '../api';
import { FormFeedback } from '../FormFeedback';
import type { FormFailure } from '../errors';
import { formatPercent, formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { colors, switchTouchTarget } from '../ui';
import { fill } from '../i18n';
import { visitDue } from '../visitDue';
import { receiptLines, withTax } from '../clientTax';
import { promoWords } from './booking/promoWords';
import { useLargeText } from './useLargeText';
import { visitCardWords } from './visitCardWords';
import { walletWords } from './walletWords';
import { themedStyles } from '../theme';

type CouponRow = {
  id: string;
  name: string;
  percent: number | null;
  amount: number | null;
  on: boolean;
  problem: VisitCoupons['available'][number]['problem'];
};

// Only subtract amounts we can itemize from the confirmed visit discount.
function discountAmount(amount: number | null | undefined) {
  return amount != null && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

function appliedCoupons(visit: ClientAppointment) {
  return Array.isArray(visit.coupons) ? visit.coupons : [];
}

/** The coupons of the visit and the client's others, in one order that a tap does not change. */
function couponRows(visit: ClientAppointment, list: VisitCoupons | undefined): CouponRow[] {
  const rows = new Map<string, CouponRow>();
  for (const c of Array.isArray(list?.available) ? list.available : []) {
    if (!c?.id || !c.name) continue;
    rows.set(c.id, {
      id: c.id,
      name: c.name,
      percent: c.discountPercent,
      amount: discountAmount(c.discountGrosze),
      on: false,
      problem: c.problem,
    });
  }
  for (const c of Array.isArray(list?.applied) ? list.applied : []) {
    if (!c?.id || !c.name) continue;
    rows.set(c.id, {
      id: c.id,
      name: c.name,
      percent: c.discountPercent,
      amount: discountAmount(c.discountGrosze),
      on: false,
      problem: null,
    });
  }
  for (const c of appliedCoupons(visit)) {
    if (!c?.id || !c.name) continue;
    rows.set(c.id, {
      id: c.id,
      name: c.name,
      percent: rows.get(c.id)?.percent ?? null,
      amount: discountAmount(c.discountGrosze),
      on: true,
      problem: null,
    });
  }
  return [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** "Coupon 10%"; the salon's own name when it says no percentage or two would read the same. */
export function couponLabels(
  coupons: { name: string; percent?: number | null }[],
  word: string,
  locale: Locale,
): string[] {
  const short = coupons.map(({ name, percent }) => {
    const written = /(\d+)\s*%|%\s*(\d+)/.exec(name);
    const value = percent ?? Number(written?.[1] ?? written?.[2]);
    return value ? `${word} ${formatPercent(value, locale)}` : null;
  });
  return coupons.map(({ name }, i) => {
    const label = short[i];
    return label && short.indexOf(label) === short.lastIndexOf(label) ? label : `${word}: ${name}`;
  });
}

/**
 * All the money of an upcoming visit in one card: the price, every discount on its own line —
 * coupons and bonuses are switches — and what is left to pay at the salon.
 */
export function VisitPayment(props: {
  t: Dictionary;
  locale: Locale;
  visit: ClientAppointment;
  /** Products put aside for the visit are paid together with it. */
  productsGrosze: number;
  /** USA: sales tax will be added on the products. */
  productsTaxed?: boolean;
  coupons?: VisitCoupons;
  /** Coupons can be changed until the salon's deadline; after it they are plain lines. */
  couponsOpen: boolean;
  couponsReady: boolean;
  couponFailure: FormFailure | null;
  /** The switch the client has just turned, until the server answers. */
  turning: { id: string; on: boolean } | null;
  busy: boolean;
  onCoupon: (id: string, apply: boolean) => void;
  bonus: ReactNode;
}) {
  const { t, locale, visit, busy, turning } = props;
  const v = t.visit;
  const words = visitCardWords[locale];
  const large = useLargeText();
  const money = (n: number) => formatPrice(n, visit.currency, locale);
  const rows = couponRows(visit, props.couponsOpen ? props.coupons : undefined);
  const labels = couponLabels(rows, v.couponUsed, locale);
  const promo = visit.promoCode;
  const promoAmount = discountAmount(promo?.discountGrosze) ?? 0;
  const price = visit.service?.priceGrosze;
  const knownTotal = [
    price,
    props.productsGrosze,
    visit.discountGrosze ?? 0,
    visit.reservedBonusGrosze ?? 0,
    visit.paidBonusGrosze ?? 0,
  ].every(Number.isSafeInteger);
  const rest =
    (discountAmount(visit.discountGrosze) ?? 0) -
    promoAmount -
    rows.reduce((sum, c) => sum + (c.on ? (c.amount ?? 0) : 0), 0);
  return (
    <View role="region" aria-label={words.payment} style={styles.card} testID="visit-payment">
      <Text role="heading" aria-level={2} style={styles.title}>
        {words.payment}
      </Text>
      <PaymentRow label={v.price} amount={Number.isSafeInteger(price) ? money(price) : '—'} />
      {promo && promoAmount > 0 ? (
        <PaymentRow
          label={`${promoWords[locale].title} ${promo.code}`}
          amount={`−${money(promoAmount)}`}
        />
      ) : null}
      {rest > 0 ? <PaymentRow label={v.discount} amount={`−${money(rest)}`} /> : null}
      {rows.map((c, i) => {
        const on = turning?.id === c.id ? turning.on : c.on;
        return (
          <PaymentRow
            key={c.id}
            label={labels[i]!}
            note={c.problem ? v.couponProblem[c.problem] : undefined}
            amount={
              c.amount != null && !c.problem ? `${on ? '−' : ''}${money(c.amount)}` : undefined
            }
            toggle={
              props.couponsOpen
                ? {
                    on,
                    disabled:
                      busy ||
                      !props.couponsReady ||
                      Boolean(c.problem) ||
                      (!c.on && !!props.couponFailure),
                    onChange: (next) => props.onCoupon(c.id, next),
                  }
                : undefined
            }
          />
        );
      })}
      {props.couponFailure ? (
        <View style={styles.row}>
          <View style={{ flexGrow: 1, gap: 4, maxWidth: '100%' }}>
            <Text style={styles.label}>{v.coupons}</Text>
            <FormFeedback failure={props.couponFailure} retryLabel={t.retry} busy={busy} />
          </View>
        </View>
      ) : null}
      {props.bonus}
      {props.productsGrosze > 0 ? (
        <PaymentRow label={t.visitProducts.title} amount={money(props.productsGrosze)} />
      ) : null}
      <View accessible style={[styles.total, large && styles.stacked]}>
        <Text style={styles.totalLabel}>{words.toPay}</Text>
        <Text style={[styles.totalAmount, !large && { marginLeft: 'auto' }]}>
          {knownTotal
            ? withTax(
                money(visitDue(visit, props.productsGrosze)),
                visit.plusTax || (props.productsTaxed && props.productsGrosze > 0),
                locale,
              )
            : '—'}
        </Text>
      </View>
    </View>
  );
}

/** A paid visit at a salon in the USA: what was bought, the sales tax, the tip and the total. */
export function VisitReceipt(props: {
  receipt: NonNullable<ClientAppointment['receipt']>;
  currency: string;
  locale: Locale;
}) {
  const large = useLargeText();
  const shown = receiptLines(props.receipt, props.locale);
  const money = (n: number) =>
    (n < 0 ? '−' : '') + formatPrice(Math.abs(n), props.currency, props.locale);
  const rows = (list: [string, number][]) =>
    list.map(([label, sum], i) => <PaymentRow key={i} label={label} amount={money(sum)} />);
  return (
    <View role="region" aria-label={shown.title} style={styles.card} testID="visit-receipt">
      <Text role="heading" aria-level={2} style={styles.title}>
        {shown.title}
      </Text>
      {rows(shown.items)}
      {rows(shown.lines)}
      <View accessible style={[styles.total, large && styles.stacked]}>
        <Text style={styles.totalLabel}>{shown.total[0]}</Text>
        <Text style={[styles.totalAmount, !large && { marginLeft: 'auto' }]}>
          {money(shown.total[1])}
        </Text>
      </View>
      <Text style={styles.note}>{shown.paid}</Text>
    </View>
  );
}

/** A paid visit: what bonuses and the client's vouchers paid, and what came back (the ledger's). */
export function PaidFromWallet({
  payment,
  currency,
  locale,
  earned = true,
}: {
  payment: NonNullable<ClientAppointment['payment']>;
  currency: string;
  locale: Locale;
  /** false: the card of the visit already says what it brought. */
  earned?: boolean;
}) {
  const words = walletWords[locale];
  const money = (amount: number) => formatPrice(amount, currency, locale);
  return (
    <>
      {payment.bonusGrosze > 0 ? (
        <PaymentRow label={words.visitBonus} amount={`−${money(payment.bonusGrosze)}`} />
      ) : null}
      {earned && payment.earnedBonusGrosze > 0 ? (
        <PaymentRow label={words.visitEarned} amount={`+${money(payment.earnedBonusGrosze)}`} />
      ) : null}
      {(Array.isArray(payment.vouchers) ? payment.vouchers : []).map(
        (voucher) =>
          voucher?.id && (
            <View key={voucher.id} accessible style={styles.voucher}>
              <Text style={styles.label}>
                {fill(words.visitVoucher, { amount: money(voucher.amountGrosze) })}
              </Text>
              <Text style={styles.label}>
                {fill(words.visitVoucherLeft, { amount: money(voucher.balanceGrosze) })}
              </Text>
            </View>
          ),
      )}
      {payment.otherVouchersGrosze ? (
        // Not a voucher of this client: what is left on it is not theirs to know.
        <View accessible style={styles.voucher}>
          <Text style={styles.label}>
            {fill(words.visitVoucher, { amount: money(payment.otherVouchersGrosze) })}
          </Text>
        </View>
      ) : null}
    </>
  );
}

export function PaymentRow(props: {
  label: string;
  note?: string;
  amount?: string;
  toggle?: { on: boolean; disabled: boolean; onChange: (on: boolean) => void };
}) {
  const large = useLargeText();
  const { toggle } = props;
  const web = Platform.OS === 'web';
  return (
    <View style={[styles.row, large && styles.stacked]}>
      <View style={styles.text}>
        <Text style={styles.label}>{props.label}</Text>
        {props.note ? <Text style={styles.note}>{props.note}</Text> : null}
      </View>
      <View style={[styles.side, large && { marginLeft: 0, justifyContent: 'space-between' }]}>
        {props.amount ? (
          <Text style={[styles.amount, toggle && !toggle.on && { color: colors.muted }]}>
            {props.amount}
          </Text>
        ) : null}
        {toggle ? (
          <Switch
            {...(web ? { activeThumbColor: colors.onAccent } : {})}
            accessibilityLabel={[props.label, props.amount, props.note].filter(Boolean).join(', ')}
            accessibilityRole={web ? undefined : 'switch'}
            accessibilityState={{ checked: toggle.on, disabled: toggle.disabled }}
            trackColor={{ true: colors.accent, false: colors.placeholder }}
            thumbColor={toggle.on ? colors.onAccent : colors.card}
            style={[web ? styles.webSwitch : switchTouchTarget, toggle.disabled && styles.off]}
            value={toggle.on}
            disabled={toggle.disabled}
            onValueChange={toggle.onChange}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, paddingBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignContent: 'center',
    columnGap: 12,
    minHeight: 42,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  voucher: { marginTop: 6, padding: 12, gap: 2, borderRadius: 12, backgroundColor: colors.soft },
  stacked: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'stretch',
    paddingVertical: 8,
  },
  text: { flexShrink: 1, minWidth: 0, paddingVertical: 6 },
  side: {
    maxWidth: '100%',
    marginLeft: 'auto',
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  label: { fontSize: 15, color: colors.ink },
  note: { fontSize: 13, color: colors.muted },
  amount: { maxWidth: '100%', fontSize: 15, fontWeight: '600', color: colors.ink },
  webSwitch: { height: 24, minHeight: 44, justifyContent: 'center' },
  off: { opacity: 0.6 },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignContent: 'center',
    columnGap: 12,
    borderTopWidth: 2,
    borderColor: colors.ink,
    paddingTop: 10,
  },
  totalLabel: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: colors.ink },
  totalAmount: { maxWidth: '100%', fontSize: 24, fontWeight: '800', color: colors.ink },
}));
