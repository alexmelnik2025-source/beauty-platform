import { clockText, inUsa } from '../american';
import { useSettleHold } from '../settleHold';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currencySign } from '../money';
import { BackHandler, useWindowDimensions, Text, TextInput, View } from 'react-native';
import type { AppointmentDetail, BusinessApi, Checkout, Locale, VisitProductSales } from '../api';
import {
  checkoutAmounts,
  isGrosze,
  readVisitDue,
  splitMoney,
  splitVoucher,
  visitMoney,
  type Settlement,
} from '../checkout';
import { billTax } from '../salesTax';
import { fill, type Dictionary } from '../i18n';
import { offeredMethods, type PaymentMethod } from '../payment';
import { promoLine } from '../promoCodes';
import { parseTip, tipInput } from '../tip';
import { typedVoucher } from '../vouchers';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { PaymentMethodPicker } from './PaymentMethodPicker';
import { ProductSalesSection } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';
import { invalidateVisitReservations, ToHandSection } from './ToHandSection';
import { UsTips, type UsTip } from './UsTips';
import { usTipWords } from './usTipWords';
import { salesTaxWords } from './salesTaxWords';
import { taxLines } from './taxLines';
import { VisitActionLayout } from './VisitActionLayout';
import { VisitVoucherSection } from './VisitVoucherSection';
import { type RestMethod, useVoucherBalance, VoucherSplit } from './VoucherSplit';
import { themedStyles } from '../theme';

type Method = Checkout['method'] | 'transfer' | 'other' | 'bonus';

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  /** With the newest totals of the products and vouchers. */
  visit: AppointmentDetail;
  busy: boolean;
  error?: string;
  /** The server did not take the voucher; shown at its code. */
  refusedVoucher?: string;
  /** False when the server would refuse a tip saved apart from the checkout. */
  mayTip?: boolean;
  /** Changes when the lists behind the sums have to be read again. */
  sumsKey?: number;
  onProducts?: (grosze: number) => void;
  onVouchers?: (grosze: number) => void;
  /** Marks a visit that is still "confirmed" as "came". */
  onCame?: () => Promise<boolean>;
  timeZone: string;
  /** Who sells: the owner, an administrator and the specialist of this visit. */
  maySell?: boolean;
  /** A product put aside was handed over and is on the bill now. */
  onHanded?: () => void;
  /** Under the payment: the client did not come. */
  noShow?: ReactNode;
  onClose: () => void;
  onPay: (settlement: Settlement) => void;
};

/** Everything about the payment on one screen: additions, discount, tip and how the client pays. */
export function VisitCheckout(props: Props) {
  const { visit, t, busy, onClose } = props;
  useSettleHold();
  const due = readVisitDue(visit);
  if (
    due === null ||
    !visit.service ||
    !visit.staff ||
    visit.paidAt ||
    !isGrosze(visit.tipGrosze) ||
    !isGrosze(visit.availableBonusGrosze ?? 0) ||
    (visit.serviceOptions != null &&
      (!Array.isArray(visit.serviceOptions) ||
        !visit.serviceOptions.every((item) => isGrosze(item?.priceGrosze))))
  ) {
    return (
      <View style={s.body}>
        <ErrorText>{t.checkout.changed}</ErrorText>
        <Button label={t.visit.close} busy={busy} onPress={onClose} />
      </View>
    );
  }
  return <CheckoutForm key={visit.id} {...props} dueGrosze={due} />;
}

function CheckoutForm({
  dueGrosze,
  api,
  t,
  locale,
  salon,
  visit,
  busy,
  error,
  refusedVoucher,
  mayTip = true,
  sumsKey,
  onProducts,
  onVouchers,
  onCame,
  timeZone,
  maySell = true,
  onHanded,
  noShow,
  onClose,
  onPay,
}: Props & { dueGrosze: number }) {
  const w = t.checkout;
  const { fontScale } = useWindowDimensions();
  const [method, setMethod] = useState<Method>();
  const [restMethod, setRestMethod] = useState<PaymentMethod | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [discount, setDiscount] = useState<string>();
  const [preset, setPreset] = useState<0 | 5 | 10 | 'custom'>(visit.tipGrosze ? 'custom' : 0);
  const american = inUsa(timeZone);
  // Nothing is chosen for the client in advance; a tip written down earlier stays.
  const [usTip, setUsTip] = useState<UsTip | undefined>(visit.tipGrosze ? 'custom' : undefined);
  const typedTip = american ? usTip === 'custom' : preset === 'custom';
  const [custom, setCustom] = useState(tipInput(visit.tipGrosze));
  const [cash, setCash] = useState('');
  const [code, setCode] = useState('');
  const [partOpen, setPartOpen] = useState(false);
  const [payout, setPayout] = useState<boolean>();
  const [usedProducts, setUsedProducts] = useState<ReactNode>(null);
  const [bill, setBill] = useState<ReactNode>(null);
  const [reservationKey, setReservationKey] = useState(0);
  const refreshReservations = useCallback(() => {
    invalidateVisitReservations(salon);
    setReservationKey((key) => key + 1);
  }, [salon]);
  const [sales, setSales] = useState<VisitProductSales>();
  // Kept while the sales are read again after a handover, so the screen does not jump.
  const placeUsedProducts = useCallback((card: ReactNode) => {
    if (card) setUsedProducts(card);
  }, []);
  const placeSales = useCallback((next: ReactNode) => {
    if (next) setBill(next);
  }, []);
  // The sum on the screen is not the bill until the handed product is on it.
  const [handing, setHanding] = useState(false);
  const [selling, setSelling] = useState(false);
  const [stale, setStale] = useState(false);
  const readSales = useCallback((next: VisitProductSales) => {
    setSales(next);
    setStale(false);
  }, []);
  const money = (n: number) => visitMoney(n, salon.currency, locale);
  const short = (n: number) => visitMoney(n, salon.currency, locale, true);
  const names: Record<Method, string> = {
    cash: t.visit.paymentMethods.cash,
    card: w.terminal,
    blik: 'BLIK',
    transfer: t.visit.paymentMethods.transfer,
    voucher: w.voucher,
    bonus: t.visit.paymentMethods.bonusy,
    mixed: w.mixed,
    other: t.visit.paymentMethods.other,
  };
  const came = visit.status !== 'confirmed';
  const extras = (visit.serviceOptions ?? []).filter((s) => selected.includes(s.id));
  const discounted = visit.discountGrosze ?? 0;
  const price = (visit.priceGrosze ?? 0) - discounted;
  const products = visit.productsGrosze ?? 0;
  const locked = visit.paidBonusGrosze ?? 0;
  const voucher = visit.voucherGrosze ?? 0;
  const rates = visit.salesTax;
  const amounts = checkoutAmounts(
    price + extras.reduce((sum, s) => sum + s.priceGrosze, 0),
    products,
    discount ?? '',
    locked,
    typedTip ? custom : american ? Number(usTip ?? 0) : preset,
    voucher,
    american,
    rates,
  );
  const tip = amounts.tip ?? 0;
  const mixed = method === 'mixed';
  const byBonus = method === 'bonus';
  const plain = byBonus || method === 'transfer' || method === 'other';
  const codeProps = { api, salon, visitId: visit.id, code, t, refusal: refusedVoucher };
  const balance = useVoucherBalance(codeProps);
  // The refusal was about the code sent, not about the one typed since.
  const [codeEdited, setCodeEdited] = useState(false);
  const codeError = balance.error || (codeEdited ? undefined : refusedVoucher);
  const [topUpMethod, setTopUpMethod] = useState<RestMethod>();
  const byCode = method === 'voucher' && amounts.total > 0;
  const split =
    byCode && !partOpen && balance.balanceGrosze !== undefined
      ? splitVoucher(balance.balanceGrosze, amounts.due, amounts.total)
      : undefined;
  const topUp = split?.rest ? topUpMethod : undefined;
  const tipBy = topUp ?? method;
  const ask = tip > 0 && !!tipBy && tipBy !== 'cash' && !plain;
  const part = parseTip(cash) ?? 0;
  const invalidPart = mixed && (part <= 0 || part >= amounts.due);
  const beforeTax = Math.max(0, amounts.net - locked + products - voucher);
  const bonus = byBonus
    ? Math.min(visit.availableBonusGrosze ?? 0, rates ? beforeTax : dueGrosze)
    : 0;
  // The server says how much of them pays for the service; what they pay for is not taxed.
  const serviceBonus = Math.min(
    bonus,
    visit.availableBonusServiceGrosze ?? Math.max(0, amounts.net - locked),
  );
  const bonusTax = billTax(
    rates,
    amounts.net - locked - serviceBonus,
    products - (bonus - serviceBonus),
  );
  const tax = (byBonus ? undefined : amounts.tax) ?? bonusTax;
  const due = rates
    ? Math.max(
        0,
        amounts.net - locked + products - bonus + tax.serviceTax + tax.productTax - voucher,
      )
    : amounts.due - bonus;
  const toPay = rates ? due + tip : amounts.total - bonus;
  // The server's checkout adds services and a discount, but does not know these ways to pay.
  const blocked =
    plain &&
    (selected.length > 0 || !!amounts.discount || (!mayTip && tip !== (visit.tipGrosze ?? 0)));
  const invalid =
    extras.length !== selected.length ||
    !amounts.validDiscount ||
    amounts.tip === null ||
    !method ||
    handing ||
    selling ||
    stale ||
    blocked ||
    invalidPart ||
    (ask && payout === undefined) ||
    (byBonus && (!came || bonus <= 0 || (toPay > 0 && !restMethod))) ||
    (byCode && (!split?.voucher || (split.rest > 0 && !topUp)));
  const showBonus = byBonus || (visit.availableBonusGrosze ?? 0) > 0 || (!came && !!visit.customer);
  const methods = offeredMethods(
    ['cash', 'card', 'blik', 'transfer', 'voucher', 'bonus', 'mixed', 'other'] as const,
    method,
    visit.paymentMethod,
  ).filter((id) => id !== 'bonus' || showBonus);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) onClose();
      return true;
    });
    return () => sub.remove();
  }, [busy, onClose]);

  // An unrelated render between a tap and the busy state must not unlock payment.
  const paying = useRef(false);
  const active = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    active.current = pay;
    return () => {
      active.current = null;
    };
  });
  // A lost connection is reported by the banner, not by an error here, so the end of
  // the busy state must also unlock the next attempt.
  const wasBusy = useRef(busy);
  useLayoutEffect(() => {
    if (!busy && (wasBusy.current || error || refusedVoucher)) paying.current = false;
    wasBusy.current = busy;
  });

  function pay() {
    if (active.current !== pay || invalid || busy || paying.current || !method) return;
    paying.current = true;

    setCodeEdited(false);
    if (method === 'transfer' || method === 'other' || method === 'bonus') {
      onPay({
        dueGrosze,
        method: method === 'bonus' ? (toPay > 0 ? restMethod : null) : method,
        tipGrosze: tip,
        ...(method === 'bonus' ? { bonusGrosze: bonus } : {}),
        ...(rates ? { taxedDueGrosze: due } : {}),
      });
      return;
    }
    onPay({
      dueGrosze,
      checkout: {
        method,
        serviceIds: selected,
        discountGrosze: amounts.discount ?? 0,
        tipGrosze: tip,
        totalGrosze: amounts.total,
        ...(mixed ? { cashGrosze: part } : {}),
        ...(ask ? { payTipNow: payout } : {}),
        ...(split
          ? {
              voucherCode: typedVoucher(code)!,
              voucherGrosze: split.voucher,
              ...(topUp ? { restMethod: topUp } : {}),
            }
          : {}),
      },
    });
  }
  function line(label: string, amount: string, strong = false) {
    return (
      <View style={s.row}>
        <Text style={[s.text, s.grow, strong && s.strong]}>{label}</Text>
        <Text style={[s.text, strong && s.strong]}>{amount}</Text>
      </View>
    );
  }
  function field(
    label: string,
    value: string,
    set: (next: string) => void,
    bad: boolean | string = false,
    voucherCode = false,
  ) {
    const problem = bad === true ? w.invalid : bad;
    return (
      <View style={{ gap: 4 }}>
        <Text style={s.text}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={problem || undefined}
          editable={!busy}
          value={value}
          onChangeText={set}
          keyboardType={voucherCode ? 'default' : 'decimal-pad'}
          autoCapitalize={voucherCode ? 'characters' : undefined}
          style={[s.field, !!problem && { borderColor: colors.danger }]}
          aria-invalid={!!problem}
        />
        {problem ? <ErrorText>! {problem}</ErrorText> : null}
      </View>
    );
  }
  // The server adds services, sells products and counts bonuses only for a visit that took place.
  const needCame = (
    <View style={{ gap: 8 }}>
      <Text style={s.text}>{w.needCame}</Text>
      <Button
        kind="secondary"
        label={t.visit.markCame}
        busy={busy}
        onPress={() => void onCame?.()}
      />
    </View>
  );

  return (
    <VisitActionLayout
      contentStyle={s.body}
      error={error ? <ErrorText>{error}</ErrorText> : null}
      action={
        <Button
          label={
            (split?.rest
              ? splitMoney(split.voucher, split.rest, salon.currency, locale)
              : money(toPay)) +
            ' · ' +
            w.settle
          }
          busy={busy}
          disabled={invalid}
          onPress={pay}
        />
      }
    >
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.visit.close}
          disabled={busy}
          style={s.close}
          onPress={onClose}
        >
          <Text style={{ color: colors.text, fontSize: 24 }}>×</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Heading>{w.settle}</Heading>
        </View>
      </View>
      <Card>
        {line(visit.service.name, short(price), true)}
        <Text style={s.muted}>
          {visit.staff.displayName} · {clockText(visit.time)}
        </Text>
        {discounted > 0 ? (
          <Text style={s.muted}>
            {t.visit.price} {short(visit.priceGrosze ?? 0)} ·{' '}
            {lowerFirst(
              visit.promoCode
                ? promoLine(visit.promoCode, locale)
                : w.discount + ': −' + short(discounted),
            )}
          </Text>
        ) : null}
        {extras.map((item) => (
          <View key={item.id}>{line(item.name, short(item.priceGrosze))}</View>
        ))}
        {bill}
      </Card>
      {usedProducts ? <Card>{usedProducts}</Card> : null}
      <ToHandSection
        key={`reservations-${reservationKey}`}
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        visit={visit}
        timeZone={timeZone}
        appointmentId={visit.id}
        canChange
        completed
        prepare={came ? undefined : onCame}
        checkout={{
          disabled: busy || stale || selling,
          saleIds: stale ? undefined : sales?.sales.map((item) => item.id),
          onBusy: setHanding,
        }}
        onHanded={() => {
          setStale(true);
          onHanded?.();
        }}
      />
      <View style={adding && { gap: 12 }}>
        <View style={s.row}>
          <Button
            kind="link"
            compact
            label={w.add}
            expanded={adding}
            onPress={() => setAdding(!adding)}
          />
          {!visit.promoCode && (
            <Button
              kind="link"
              compact
              label={w.discount}
              onPress={() => setDiscount(discount === undefined ? '' : undefined)}
            />
          )}
        </View>
        {/* Always read, for the lines of the bill and the row of used products. */}
        <View style={adding && s.card}>
          {adding && !came ? needCame : null}
          {adding && came
            ? visit.serviceOptions?.map((item) => (
                <Button
                  key={item.id}
                  kind="secondary"
                  selected={selected.includes(item.id)}
                  disabled={busy}
                  label={item.name + ' · ' + money(item.priceGrosze)}
                  onPress={() =>
                    setSelected(
                      selected.includes(item.id)
                        ? selected.filter((id) => id !== item.id)
                        : [...selected, item.id],
                    )
                  }
                />
              ))
            : null}
          <ProductSalesSection
            onRemoved={refreshReservations}
            key={sumsKey}
            api={api}
            t={t}
            locale={locale}
            salon={salon}
            appointmentId={visit.id}
            visitStaffId={visit.staff.id}
            completed={came}
            canChange
            onTotal={onProducts}
            onSales={readSales}
            placeSales={placeSales}
            maySell={maySell}
            prepare={onCame}
            onBusy={setSelling}
            placeUsedProducts={placeUsedProducts}
            totalOnly={!adding}
          />
        </View>
      </View>
      {discount !== undefined
        ? field(
            w.discount + ' (' + currencySign(salon.currency) + ')',
            discount,
            setDiscount,
            !amounts.validDiscount,
          )
        : null}
      <Text style={s.title}>{fill(w.tips, { name: visit.staff.displayName })}</Text>
      {american ? (
        <UsTips
          locale={locale}
          bill={amounts.net + products}
          value={usTip}
          onChange={setUsTip}
          money={money}
          largeText={fontScale >= 1.5}
          disabled={busy}
        />
      ) : (
        <View style={s.row}>
          {([0, 5, 10, 'custom'] as const).map((n) => {
            const title =
              n === 'custom' ? '…' : short(Math.round((Math.max(0, amounts.net) * n) / 100));
            const subtitle = n === 'custom' ? w.custom : n + '%';
            return (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityLabel={subtitle}
                accessibilityState={{ selected: n === preset }}
                aria-pressed={n === preset}
                disabled={busy}
                style={[
                  s.choice,
                  s.pill,
                  fontScale >= 1.5 && s.largePill,
                  n === preset && s.active,
                ]}
                onPress={() => setPreset(n)}
              >
                <Text style={s.bold}>{title}</Text>
                <Text style={s.small}>{subtitle}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {typedTip
        ? field(
            fill(t.visit.tip, { currency: currencySign(salon.currency) }),
            custom,
            setCustom,
            amounts.tip === null,
          )
        : null}
      <Text style={s.title}>{t.visit.paymentMethod}</Text>
      <View style={s.row}>
        {methods.map((id) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={id === 'mixed' ? `${w.mixed} (${w.mixedHint})` : names[id]}
            disabled={busy}
            accessibilityState={{ selected: id === method }}
            aria-pressed={id === method}
            style={[s.choice, fontScale >= 1.5 && s.wide, id === method && s.active]}
            onPress={() => {
              setMethod(id);
              setPayout(undefined);
            }}
          >
            <Text style={s.bold}>{names[id]}</Text>
            {id === 'mixed' ? <Text style={s.small}>{w.mixedHint}</Text> : null}
          </Pressable>
        ))}
      </View>
      {mixed ? field(names.cash, cash, setCash, !!cash && invalidPart) : null}
      {byCode && !partOpen ? (
        <>
          {field(
            w.code,
            code,
            (next) => {
              setCode(next);
              setCodeEdited(true);
            },
            codeError,
            true,
          )}
          {balance.loading ? <Text style={s.muted}>{t.loading}</Text> : null}
          {split ? (
            <VoucherSplit
              t={t}
              locale={locale}
              currency={salon.currency}
              balanceGrosze={balance.balanceGrosze!}
              split={split}
              method={topUpMethod}
              setMethod={setTopUpMethod}
              disabled={busy}
            />
          ) : null}
        </>
      ) : null}
      {locked === 0 ? (
        // Always read: a voucher used earlier lowers the sum of any other payment too.
        <View style={method !== 'voucher' && { display: 'none' }}>
          <VisitVoucherSection
            key={sumsKey}
            api={api}
            t={t}
            locale={locale}
            salon={salon}
            appointmentId={visit.id}
            toPayGrosze={visit.priceGrosze === null ? null : rates ? dueGrosze + voucher : price}
            serviceName={visit.service.name}
            openLabel={w.partVoucher}
            onTotal={onVouchers}
            onOpen={setPartOpen}
          />
        </View>
      ) : null}
      {byBonus && !came ? needCame : null}
      {byBonus && came && toPay > 0 ? (
        <PaymentMethodPicker
          t={t}
          label={fill(w.rest, { amount: money(toPay) })}
          value={restMethod}
          onChange={setRestMethod}
          disabled={busy}
        />
      ) : null}
      {blocked ? <ErrorText>! {w.plainOnly}</ErrorText> : null}
      {ask ? (
        <View style={s.question}>
          <Text style={s.strong}>
            {fill(t.visit.tipShown, { amount: short(tip) })} · {mixed ? names.card : names[tipBy]}
          </Text>
          <Text style={s.text}>{fill(w.ask, { name: visit.staff.displayName })}</Text>
          <View style={s.row}>
            {[true, false].map((now) => (
              <View
                key={String(now)}
                style={{ flexGrow: 1, flexBasis: 110, minWidth: 'auto', maxWidth: '100%' }}
              >
                <Button
                  compact
                  kind={payout === now ? 'primary' : 'secondary'}
                  disabled={busy}
                  label={now ? w.now : w.later}
                  onPress={() => setPayout(now)}
                />
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <View style={american ? s.card : { gap: 10 }}>
        {line(t.visit.service, money(amounts.net))}
        {products > 0 ? line(t.products.title, money(products)) : null}
        {taxLines(
          rates && { ...rates, serviceTaxGrosze: tax.serviceTax, productTaxGrosze: tax.productTax },
          locale,
        ).map(([label, cents]) => (
          <View key={label}>{line(label, money(cents))}</View>
        ))}
        {line(
          american
            ? usTipWords[locale].tip + (usTip && usTip !== 'custom' ? ` ${usTip}%` : '')
            : w.noRevenue,
          money(tip),
        )}
        {locked > 0 ? line(names.bonus, '−' + money(locked)) : null}
        {voucher > 0 ? line(w.voucher, '−' + money(voucher)) : null}
        {amounts.returned ? line(salesTaxWords[locale].returned, money(amounts.returned)) : null}
        {byBonus && came ? line(names.bonus, bonus > 0 ? '−' + money(bonus) : money(0)) : null}
        {mixed && !invalidPart ? (
          <>
            {line(names.cash, money(part))}
            {line(names.card, money(amounts.total - part))}
          </>
        ) : null}
        {split && topUp ? (
          <>
            {line(w.voucher, money(split.voucher))}
            {line(names[topUp], money(split.rest))}
          </>
        ) : null}
        {ask && payout ? line(w.out, '−' + money(tip)) : null}
        {american ? (
          <View style={s.total}>{line(t.accounting.total, money(toPay), true)}</View>
        ) : null}
      </View>
      {noShow}
    </VisitActionLayout>
  );
}
const s = themedStyles(() => ({
  body: { padding: 16, flexGrow: 1, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  close: {
    borderRadius: 24,
    backgroundColor: colors.card,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { maxWidth: '100%', fontSize: 16, color: colors.ink },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 88 },
  strong: { maxWidth: '100%', fontSize: 16, color: colors.ink, fontWeight: '700' },
  bold: {
    maxWidth: '100%',
    fontSize: 16,
    color: colors.ink,
    fontWeight: '600',
    textAlign: 'center',
  },
  small: { maxWidth: '100%', fontSize: 14, color: colors.muted, textAlign: 'center' },
  muted: { maxWidth: '100%', fontSize: 15, color: colors.muted },
  choice: {
    flexGrow: 1,
    flexBasis: '45%',
    maxWidth: '100%',
    // A word that does not fit half of a small screen moves the button to its own row.
    minWidth: 'auto',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 2,
    borderRadius: 16,
    padding: 6,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pill: { flexBasis: '21%', paddingHorizontal: 3, minHeight: 56 },
  largePill: { flexBasis: '45%' },
  wide: { flexBasis: '100%' },
  active: { borderColor: colors.accent },
  total: { borderTopWidth: 2, borderColor: colors.ink, paddingTop: 10 },
  field: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 10,
    minHeight: 46,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  question: {
    backgroundColor: colors.noticeSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.noticeBorder,
    padding: 12,
    gap: 10,
  },
}));
