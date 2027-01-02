import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  DELIVERY_CURRENCIES,
  type DeliveryErrors,
  type DeliveryLineText,
  type DeliveryText,
} from '../../../shared/deliveryDetails';
import { deliveryWords } from '../../../shared/deliveryWords';
import type { BusinessApi, Locale, Product, PurchasePrices } from '../api';
import { formatPrice, shortDay } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { currencySign } from '../money';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { themedStyles } from '../theme';
import type { SalonChoice } from './SalonsScreen';
import { StockGroup, StockRow } from './StockParts';

/** N73: everything a delivery may say besides the pieces. Folded, so one number is enough. */
export function DeliveryDetails({
  t,
  locale,
  salonCurrency,
  products,
  listSupplier,
  text,
  errors,
  wrong,
  busy,
  onChange,
}: {
  t: Dictionary;
  locale: Locale;
  salonCurrency: string;
  /** The products that came. */
  products: readonly Pick<Product, 'id' | 'name' | 'purchasePriceGrosze'>[];
  /** The one the list shows, '' = all. */
  listSupplier: string;
  text: DeliveryText;
  errors: DeliveryErrors;
  wrong: boolean;
  busy: boolean;
  onChange: (change: (current: DeliveryText) => DeliveryText) => void;
}) {
  const w = deliveryWords[locale];
  const p = t.products;
  const [asked, setAsked] = useState(false);
  // A wrong field is never hidden.
  const open = asked || wrong;
  const currency = text.currency || salonCurrency;
  const sign = currencySign(currency);
  const set = (change: Partial<DeliveryText>) => onChange((now) => ({ ...now, ...change }));
  const setLine = (id: string, change: DeliveryLineText) =>
    onChange((now) => ({
      ...now,
      lines: { ...now.lines, [id]: { ...now.lines[id], ...change } },
    }));
  const currencies = [...new Set([salonCurrency, ...DELIVERY_CURRENCIES])];
  return (
    <View style={{ gap: 10, marginTop: 10 }} testID="delivery-details">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={w.more}
        accessibilityHint={w.optional}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setAsked(!open)}
        style={styles.toggle}
      >
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text style={styles.name}>{w.more}</Text>
          <Text style={styles.muted}>{w.optional}</Text>
        </View>
        <Text aria-hidden style={styles.muted}>
          {open ? '⌄' : '›'}
        </Text>
      </Pressable>
      {open ? (
        <FormView style={{ gap: 12 }}>
          {products.length === 0 ? <Text style={styles.muted}>{w.empty}</Text> : null}
          {products.map(({ id, name, purchasePriceGrosze }) => {
            const line = text.lines[id] ?? {};
            const field = (label: string) => `${label} — ${name}`;
            return (
              <View key={id} style={styles.line} testID={`delivery-line-${id}`}>
                <Text style={styles.name}>{name}</Text>
                <View style={styles.fields}>
                  <Labelled
                    label={`${w.price} (${sign})`}
                    hint={
                      purchasePriceGrosze === null
                        ? undefined
                        : fill(w.now, {
                            amount: formatPrice(purchasePriceGrosze, salonCurrency, locale),
                          })
                    }
                  >
                    <FormField
                      accessibilityLabel={field(w.price)}
                      error={errors.lines[id]?.price ? p.priceInvalid : undefined}
                      keyboardType="decimal-pad"
                      editable={!busy}
                      placeholder="—"
                      value={line.price ?? ''}
                      onChangeText={(price) => setLine(id, { price })}
                      style={styles.input}
                    />
                  </Labelled>
                  <Labelled label={w.lot}>
                    <FormField
                      accessibilityLabel={field(w.lot)}
                      editable={!busy}
                      placeholder="—"
                      maxLength={80}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      value={line.lot ?? ''}
                      onChangeText={(lot) => setLine(id, { lot })}
                      style={styles.input}
                    />
                  </Labelled>
                  <Labelled label={w.expires}>
                    <FormField
                      accessibilityLabel={field(w.expires)}
                      error={errors.lines[id]?.expires ? w.wrongDate : undefined}
                      editable={!busy}
                      placeholder="—"
                      maxLength={10}
                      keyboardType="numbers-and-punctuation"
                      value={line.expires ?? ''}
                      onChangeText={(expires) => setLine(id, { expires })}
                      style={styles.input}
                    />
                  </Labelled>
                </View>
              </View>
            );
          })}
          <View style={styles.fields}>
            <Labelled label={p.supplier}>
              <FormField
                accessibilityLabel={p.supplier}
                editable={!busy}
                placeholder={listSupplier || '—'}
                maxLength={80}
                value={text.supplier}
                onChangeText={(supplier) => set({ supplier })}
                style={styles.input}
              />
            </Labelled>
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.muted}>{w.currency}</Text>
            <View role="group" accessibilityLabel={w.currency} style={styles.choices}>
              {currencies.map((code) => {
                const on = code === currency;
                return (
                  <Pressable
                    key={code}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on, disabled: busy }}
                    disabled={busy}
                    onPress={() => set({ currency: code === salonCurrency ? '' : code })}
                    style={[styles.choice, on && styles.chosen]}
                  >
                    <Text style={[styles.name, on && { color: colors.onAccent }]}>{code}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={styles.fields}>
            <Labelled label={`${w.shipping} (${sign})`} hint={w.shippingHint}>
              <FormField
                accessibilityLabel={w.shipping}
                error={
                  errors.shipping === 'money'
                    ? p.priceInvalid
                    : errors.shipping
                      ? w.needsPrice
                      : undefined
                }
                keyboardType="decimal-pad"
                editable={!busy}
                placeholder="—"
                value={text.shipping}
                onChangeText={(shipping) => set({ shipping })}
                style={styles.input}
              />
            </Labelled>
            {currency === salonCurrency ? null : (
              <Labelled
                label={fill(w.rate, { from: currency, to: salonCurrency })}
                hint={w.rateHint}
              >
                <FormField
                  accessibilityLabel={fill(w.rate, { from: currency, to: salonCurrency })}
                  error={errors.rate ? w.wrongRate : undefined}
                  keyboardType="decimal-pad"
                  editable={!busy}
                  placeholder="—"
                  value={text.rate}
                  onChangeText={(rate) => set({ rate })}
                  style={styles.input}
                />
              </Labelled>
            )}
          </View>
          <Text style={styles.muted}>{w.hint}</Text>
        </FormView>
      ) : null}
    </View>
  );
}

export function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.muted}>{label}</Text>
      {children}
      {hint ? <Text style={styles.muted}>{hint}</Text> : null}
    </View>
  );
}

/** N73: how the purchase price changed from one delivery to the next. Read when it is opened. */
export function DeliveryPrices({
  api,
  t,
  locale,
  salon,
  product,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  product: Product;
}) {
  const w = deliveryWords[locale];
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PurchasePrices | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    setOpen(true);
    api.purchasePrices(salon.orgId, salon.locationId, product.id).then(setList, (cause) => {
      setError(errorText(cause, t) || t.error.network);
    });
  };
  const percent = (n: number) =>
    new Intl.NumberFormat(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 1 }).format(
      n,
    ) + '%';
  return (
    <View style={{ gap: 8 }} testID="delivery-prices">
      <StockGroup>
        <StockRow
          last={!open || !list?.prices.length}
          label={w.prices}
          expanded={open}
          onPress={() => (open ? setOpen(false) : load())}
        />
        {open
          ? list?.prices.map((price, i) => (
              <StockRow
                key={price.id}
                last={i === list.prices.length - 1}
                label={formatPrice(price.unitCostGrosze, list.currency, locale)}
                sub={[
                  shortDay(price.date + 'T12:00:00Z', 'UTC', locale),
                  price.supplier,
                  fill(t.shop.pieces, { n: String(price.quantity) }),
                  price.exchangeRate !== null &&
                    formatPrice(price.unitPriceGrosze, price.priceCurrency, locale),
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={price.changePercent ? percent(price.changePercent) : undefined}
              />
            ))
          : null}
      </StockGroup>
      {open && error ? (
        <View>
          <ErrorText>{error}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={load} />
        </View>
      ) : open && !list ? (
        <Text style={styles.muted} role="status">
          {t.loading}
        </Text>
      ) : open && !list?.prices.length ? (
        <Text style={styles.muted}>{w.noPrices}</Text>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  toggle: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
  line: { gap: 6, paddingBottom: 10, borderBottomWidth: 1, borderColor: colors.line },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 0, gap: 4 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chosen: { backgroundColor: colors.accent, borderColor: colors.accent },
  input: {
    minHeight: 44,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    color: colors.ink,
  },
}));
