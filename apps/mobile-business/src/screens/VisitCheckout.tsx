import { promoLine } from '../promoCodes';
import { useEffect, useState } from 'react';
import { BackHandler, useWindowDimensions, StyleSheet, Text, TextInput, View } from 'react-native';
import type { AppointmentDetail, BusinessApi, Checkout, Locale } from '../api';
import { formatPrice } from '../day';
import { fill, type Dictionary } from '../i18n';
import { parseTip, tipInput } from '../tip';
import { checkoutAmounts } from '../checkout';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { ProductSalesSection } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';
import { VisitActionLayout } from './VisitActionLayout';

export function VisitCheckout({
  api,
  t,
  locale,
  salon,
  visit,
  busy,
  error,
  onClose,
  onPay,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  visit: AppointmentDetail;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onPay: (input: Checkout) => void;
}) {
  const w = t.checkout;
  const { fontScale } = useWindowDimensions();
  const [payment, setPayment] = useState(false);
  const [method, setMethod] = useState<Checkout['method']>();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [products, setProducts] = useState(visit.productsGrosze ?? 0);
  const [discount, setDiscount] = useState<string>();
  const [preset, setPreset] = useState<0 | 5 | 10 | 'custom'>(visit.tipGrosze ? 'custom' : 0);
  const [custom, setCustom] = useState(tipInput(visit.tipGrosze));
  const [cash, setCash] = useState('');
  const [code, setCode] = useState('');
  const [payout, setPayout] = useState<boolean>();
  const money = (n: number) => formatPrice(n, salon.currency, locale);
  const pillMoney = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: salon.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const methods = {
    cash: t.visit.paymentMethods.cash,
    card: w.terminal,
    blik: 'BLIK',
    voucher: w.voucher,
    mixed: w.mixed,
  };
  const extras = (visit.serviceOptions ?? []).filter((s) => selected.includes(s.id));
  const price = (visit.priceGrosze ?? 0) - (visit.discountGrosze ?? 0);
  const bonus = visit.paidBonusGrosze ?? 0;
  const voucher = visit.voucherGrosze ?? 0;
  const amounts = checkoutAmounts(
    price + extras.reduce((sum, s) => sum + s.priceGrosze, 0),
    products,
    discount ?? '',
    bonus + voucher,
    preset === 'custom' ? custom : preset,
  );
  const tip = amounts.tip ?? 0;
  const ask = tip > 0 && method !== 'cash' && !!method;
  const mixed = method === 'mixed';
  const part = parseTip(cash) ?? 0;
  const invalidPart = mixed && (part <= 0 || part >= amounts.due);
  const invalid =
    !amounts.validDiscount ||
    amounts.tip === null ||
    (payment &&
      (!method ||
        invalidPart ||
        (ask && payout === undefined) ||
        (method === 'voucher' && amounts.total > 0 && !code.trim())));
  function back() {
    if (!busy) {
      if (payment) setPayment(false);
      else onClose();
    }
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) {
        if (payment) setPayment(false);
        else onClose();
      }
      return true;
    });
    return () => sub.remove();
  }, [busy, payment, onClose]);
  function next() {
    if (invalid || busy) return;
    if (!payment) {
      setPayment(true);
      setPayout(undefined);
      return;
    }
    if (method)
      onPay({
        method,
        serviceIds: selected,
        discountGrosze: amounts.discount ?? 0,
        tipGrosze: tip,
        totalGrosze: amounts.total,
        ...(mixed ? { cashGrosze: part } : {}),
        ...(ask ? { payTipNow: payout } : {}),
        ...(method === 'voucher' ? { voucherCode: code.trim() } : {}),
      });
  }
  function line(label: string, n: number, strong = false) {
    return (
      <View style={s.row}>
        <Text style={[s.text, { flexGrow: 1, flexShrink: 1, flexBasis: 88 }, strong && s.bold]}>
          {label}
        </Text>
        <Text style={[s.text, strong && s.bold]}>{money(n)}</Text>
      </View>
    );
  }
  function field(
    label: string,
    value: string,
    set: (next: string) => void,
    bad = false,
    voucherCode = false,
  ) {
    return (
      <View style={{ gap: 4 }}>
        <Text style={s.text}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          editable={!busy}
          value={value}
          onChangeText={set}
          keyboardType={voucherCode ? 'default' : 'decimal-pad'}
          style={[s.field, bad && { borderColor: colors.danger }]}
          aria-invalid={bad}
        />
        {bad ? <ErrorText>! {w.invalid}</ErrorText> : null}
      </View>
    );
  }
  return (
    <VisitActionLayout
      key={payment ? 'method' : 'checkout'}
      contentStyle={s.body}
      error={error ? <ErrorText>{error}</ErrorText> : null}
      action={
        <Button
          label={money(amounts.total) + ' · ' + (payment ? w.settle : w.next)}
          disabled={invalid}
          busy={busy}
          onPress={next}
        />
      }
    >
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          accessibilityLabel={payment ? t.visit.back : t.visit.close}
          style={s.close}
          onPress={back}
        >
          <Text style={{ fontSize: 24 }}>{payment ? '‹' : '×'}</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Heading>{payment ? t.visit.paymentMethod : w.settle}</Heading>
        </View>
      </View>
      {!payment ? (
        <>
          <Card>
            {line(visit.service.name, price, true)}
            {visit.promoCode ? (
              <Text style={s.text}>{promoLine(visit.promoCode, locale)}</Text>
            ) : null}
            <Text style={s.muted}>
              {visit.staff.displayName} · {visit.time}
            </Text>
            {extras.map((item) => (
              <View key={item.id}>{line(item.name, item.priceGrosze)}</View>
            ))}
          </Card>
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
          {adding ? (
            <Card>
              {visit.serviceOptions?.map((item) => (
                <Button
                  key={item.id}
                  kind="secondary"
                  selected={selected.includes(item.id)}
                  label={item.name + ' · ' + money(item.priceGrosze)}
                  onPress={() =>
                    setSelected(
                      selected.includes(item.id)
                        ? selected.filter((id) => id !== item.id)
                        : [...selected, item.id],
                    )
                  }
                />
              ))}
              <ProductSalesSection
                api={api}
                t={t}
                locale={locale}
                salon={salon}
                appointmentId={visit.id}
                completed
                canChange
                onTotal={setProducts}
              />
            </Card>
          ) : null}
          {discount !== undefined
            ? field(
                w.discount + ' (' + salon.currency + ')',
                discount,
                setDiscount,
                !amounts.validDiscount,
              )
            : null}
          <View style={{ flex: 1 }} />
          <Text style={[s.muted, { textAlign: 'center', fontWeight: '700' }]}>
            {fill(w.tips, { name: visit.staff.displayName })}
          </Text>
          <View style={s.row}>
            {([0, 5, 10, 'custom'] as const).map((n) => {
              const title =
                n === 'custom'
                  ? '…'
                  : pillMoney.format(Math.round((Math.max(0, amounts.net) * n) / 100) / 100);
              const subtitle = n === 'custom' ? w.custom : n + '%';
              return (
                <Pressable
                  key={n}
                  accessibilityRole="button"
                  accessibilityLabel={subtitle}
                  accessibilityState={{ selected: n === preset }}
                  style={[
                    s.choice,
                    s.pill,
                    fontScale >= 1.5 && s.largePill,
                    n === preset && s.active,
                  ]}
                  onPress={() => setPreset(n)}
                >
                  <Text style={s.bold}>{title}</Text>
                  <Text style={s.muted}>{subtitle}</Text>
                </Pressable>
              );
            })}
          </View>
          {preset === 'custom'
            ? field(
                fill(t.visit.tip, { currency: salon.currency }),
                custom,
                setCustom,
                amounts.tip === null,
              )
            : null}
          {line(t.visit.service, amounts.net)}
          {products > 0 ? line(t.products.title, products) : null}
          {line(w.noRevenue, tip)}
        </>
      ) : (
        <>
          <View style={s.row}>
            {(['cash', 'card', 'blik', 'voucher', 'mixed'] as const).map((id) => (
              <Pressable
                key={id}
                accessibilityRole="button"
                disabled={busy}
                accessibilityState={{ selected: id === method }}
                style={[s.choice, id === method && s.active]}
                onPress={() => {
                  setMethod(id);
                  setPayout(undefined);
                }}
              >
                <Text style={s.bold}>{methods[id]}</Text>
              </Pressable>
            ))}
          </View>
          {mixed ? field(methods.cash, cash, setCash, !!cash && invalidPart) : null}
          {method === 'voucher' && amounts.total > 0
            ? field(w.code, code, setCode, false, true)
            : null}
          {ask ? (
            <View style={s.question}>
              <Text style={s.bold}>
                {fill(t.visit.tipShown, { amount: money(tip) })} ·{' '}
                {mixed ? methods.card : methods[method!]}
              </Text>
              <Text style={s.text}>{fill(w.ask, { name: visit.staff.displayName })}</Text>
              <View style={s.row}>
                {[true, false].map((now) => (
                  <View key={String(now)} style={{ flexGrow: 1, flexBasis: 110 }}>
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
          <View style={{ flex: 1 }} />
          {mixed ? line(methods.cash, part) : null}
          {method
            ? line(mixed ? methods.card : methods[method], amounts.total - (mixed ? part : 0), true)
            : null}
          {ask && payout ? line(w.out, -tip) : null}
        </>
      )}
      {bonus > 0 ? line(t.visit.paymentMethods.bonusy, bonus) : null}
      {voucher > 0 ? line(w.voucher, voucher) : null}
    </VisitActionLayout>
  );
}
const s = StyleSheet.create({
  body: { padding: 16, flexGrow: 1, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  close: {
    borderRadius: 24,
    backgroundColor: colors.card,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { maxWidth: '100%', fontSize: 15, color: colors.ink },
  bold: {
    maxWidth: '100%',
    fontSize: 15,
    color: colors.ink,
    fontWeight: '700',
    textAlign: 'center',
  },
  muted: { maxWidth: '100%', fontSize: 13, color: colors.muted },
  choice: {
    flexGrow: 1,
    flexBasis: '45%',
    maxWidth: '100%',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 2,
    borderRadius: 18,
    padding: 10,
    minHeight: 56,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pill: { flexBasis: '21%', paddingHorizontal: 3, minWidth: 'auto' },
  largePill: { flexBasis: '45%' },
  active: { borderColor: colors.ink },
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
    backgroundColor: '#fff8e6',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#efcf86',
    padding: 12,
    gap: 10,
  },
});
