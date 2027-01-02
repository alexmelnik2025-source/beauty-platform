import { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Switch,
  Text,
  useWindowDimensions,
  View,
  type TextStyle,
} from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type GiftVoucherOrder,
  type GiftVoucherSettings,
  type Locale,
} from '../api';
import { wrapAmount } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView as ScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable, switchTouchTarget } from '../ui';
import {
  amountsText,
  ORDER_METHODS,
  orderClient,
  payableOrder,
  orderKey,
  orderLine,
  orderPayError,
  readSellingForm,
  sellingForm,
  voucherMoney,
  type OrderMethod,
  type OrderWords,
  type SellingForm,
} from '../voucherOrders';
import { offeredMethods } from '../payment';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

/** "Bony czekają na zapłatę": every card says that it is a gift voucher. */
export function WaitingOrders(props: {
  orders: GiftVoucherOrder[];
  /** All that wait; `orders` may be only the ones that were searched for. */
  count: number;
  today: string;
  currency: string;
  locale: Locale;
  w: OrderWords;
  onPay: (order: GiftVoucherOrder) => void;
}) {
  const { w, orders, count } = props;
  if (!Array.isArray(orders)) return <ErrorText>{w.ordersFailed}</ErrorText>;
  const payable = orders.filter(payableOrder);
  const shown = payable.length === count ? String(count) : `${payable.length} / ${count}`;
  const labels = new Map<string, number>();
  const rows = payable.map((order) => {
    const amount = voucherMoney(order.amountGrosze, props.currency, props.locale);
    const label = `${w.take}: ${w.item}, ${orderClient(order, w)}, ${amount}`;
    labels.set(label, (labels.get(label) ?? 0) + 1);
    return { order, amount, label };
  });
  return (
    <View style={styles.list}>
      <Text role="heading" aria-level={2} style={styles.subheading}>
        {fill(w.waiting, { n: shown })}
      </Text>
      {payable.length !== orders.length ? <ErrorText>{w.ordersFailed}</ErrorText> : null}
      {rows.map(({ order, amount, label }) => {
        return (
          <Card key={order.id}>
            <View style={styles.titleRow}>
              <Text style={styles.bold}>{w.item}</Text>
              <Text style={styles.bold}>{amount}</Text>
            </View>
            <Text style={styles.text}>{orderClient(order, w)}</Text>
            <Text style={styles.muted}>{orderLine(order, props.today, w)}</Text>
            <View style={styles.take}>
              <Button
                label={w.take}
                a11yLabel={labels.get(label) === 1 ? label : `${label}, № ${order.number}`}
                onPress={() => props.onPay(order)}
              />
            </View>
          </Card>
        );
      })}
    </View>
  );
}

/** "Zapłata za bon": the money is taken as usual, here it is only written down. */
export function VoucherPayment(props: {
  api: BusinessApi;
  t: Dictionary;
  w: OrderWords;
  locale: Locale;
  salon: SalonChoice;
  order: GiftVoucherOrder;
  /** `paid`: by this tap. Otherwise the order is closed already and `text` says why. */
  onDone: (paid: boolean, text?: string) => void;
  onBack: () => void;
}) {
  const { api, t, w, salon, order, onBack } = props;
  const { width, fontScale } = useWindowDimensions();
  const [method, setMethod] = useState<OrderMethod | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const paying = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // One key for one payment: a repeated tap after a lost answer is the same payment.
  const attempt = useRef<{ method: OrderMethod; key: string } | null>(null);
  const amount = voucherMoney(order.amountGrosze, salon.currency, props.locale);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!paying.current) onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  async function pay() {
    if (paying.current) return;
    if (!method) return setMissing(true);
    paying.current = true;
    setBusy(true);
    setError('');
    if (attempt.current?.method !== method) attempt.current = { method, key: orderKey() };
    try {
      const result = await api.payVoucherOrder(
        salon.orgId,
        salon.locationId,
        order.id,
        method,
        attempt.current.key,
      );
      if (
        result?.status !== 'paid' ||
        result.id !== order.id ||
        result.number !== order.number ||
        result.amountGrosze !== order.amountGrosze
      ) {
        throw new Error('Unconfirmed voucher payment');
      }
    } catch (e) {
      if (!mounted.current) return;
      const failure = orderPayError(e, t, w);
      if (failure.closed) return props.onDone(false, failure.text);
      paying.current = false;
      setError(failure.text);
      setBusy(false);
      return;
    }
    if (mounted.current) props.onDone(true);
  }

  const stack = width <= 320 || fontScale >= 1.3;
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.back}>
        <Button
          kind="link"
          label={`‹ ${w.list}`}
          a11yLabel={w.list}
          disabled={busy}
          onPress={onBack}
        />
      </View>
      <View>
        <Heading>{w.payTitle}</Heading>
        <Text style={styles.muted}>
          {orderClient(order, w)} · № {order.number}
        </Text>
      </View>
      <Text style={styles.amount}>{stack ? wrapAmount(amount) : amount}</Text>
      <Text style={styles.subheading}>{w.method}</Text>
      <View
        style={stack ? styles.stack : styles.methods}
        accessibilityRole="radiogroup"
        accessibilityLabel={w.method}
      >
        {offeredMethods(ORDER_METHODS).map((value) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityLabel={t.visit.paymentMethods[value]}
            accessibilityState={{ checked: method === value, disabled: busy }}
            aria-checked={method === value}
            disabled={busy}
            onPress={() => {
              setMethod(value);
              setMissing(false);
            }}
            style={[styles.method, !stack && styles.grow, method === value && styles.methodOn]}
          >
            <Text style={[styles.bold, method === value && { color: colors.onAccent }]}>
              {t.visit.paymentMethods[value]}
            </Text>
          </Pressable>
        ))}
      </View>
      {missing ? <ErrorText>{w.chooseMethod}</ErrorText> : null}
      <View style={styles.note}>
        <Text style={styles.muted}>{fill(w.payNote, { amount })}</Text>
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={fill(w.paid, { amount })} busy={busy} onPress={pay} />
    </ScrollView>
  );
}

function AmountField(props: {
  label: string;
  value: string;
  error?: string;
  editable: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.muted}>{props.label}</Text>
      <FormField
        editable={props.editable}
        error={props.error}
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChange}
        // The comma between the amounts is on the full keyboard only.
        autoCorrect={false}
        style={styles.input}
      />
    </View>
  );
}

function validSettings(settings: GiftVoucherSettings) {
  return (
    typeof settings?.enabled === 'boolean' && !('wrong' in readSellingForm(sellingForm(settings)))
  );
}

/** The owner's switch "Sprzedawaj karty podarunkowe w aplikacji" and the amounts the client sees. */
export function VoucherSelling(props: {
  api: BusinessApi;
  t: Dictionary;
  w: OrderWords;
  locale: Locale;
  salon: SalonChoice;
}) {
  const { api, t, w, salon } = props;
  const { orgId, locationId, currency } = salon;
  const { fontScale } = useWindowDimensions();
  const [settings, setSettings] = useState<GiftVoucherSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [form, setForm] = useState<SellingForm | null>(null);
  const [wrong, setWrong] = useState<'amounts' | 'min' | 'max' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [hint, setHint] = useState(false);

  useEffect(() => {
    let live = true;
    api.voucherSettings(orgId, locationId).then(
      (next) => {
        if (!live) return;
        if (!validSettings(next)) return setFailed(true);
        setFailed(false);
        setSettings(next);
      },
      // A server without this feature yet: no switch at all.
      (e) => live && setFailed(!(e instanceof ApiError && e.status === 404)),
    );
    return () => {
      live = false;
    };
  }, [api, orgId, locationId, tries]);

  async function save(next: GiftVoucherSettings) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveVoucherSettings(orgId, locationId, next);
      if (!validSettings(saved)) return setError(t.error.generic);
      setSettings(saved);
      setForm(null);
    } catch (e) {
      setError(errorText(e, t) || t.error.network);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (!settings)
    return failed ? (
      <Button
        kind="link"
        label={`${w.sellInApp}: ${t.retry}`}
        onPress={() => setTries((n) => n + 1)}
      />
    ) : null;

  const change = (patch: Partial<SellingForm>) => {
    if (!form) return;
    const next = { ...form, ...patch };
    setForm(next);
    if (wrong && wrong in patch) setWrong(null);
    // Lowering the minimum can also resolve a maximum below it.
    else if (wrong === 'max' && 'min' in patch && !('wrong' in readSellingForm(next)))
      setWrong(null);
  };
  return (
    <Card>
      <View style={[styles.switchRow, styles.wrap]}>
        <Text style={[styles.bold, styles.switchLabel, { flexBasis: 120 * fontScale }]}>
          {w.sellInApp}
        </Text>
        <View style={[styles.switchRow, styles.switch]}>
          <Button
            kind="link"
            compact
            label="ⓘ"
            a11yLabel={`${t.navigation.more}: ${w.sellInApp}`}
            expanded={hint}
            onPress={() => setHint((open) => !open)}
          />
          <Switch
            accessibilityLabel={w.sellInApp}
            style={switchTouchTarget}
            value={settings.enabled}
            disabled={busy}
            trackColor={{ false: colors.line, true: colors.ink }}
            thumbColor={settings.enabled ? colors.onAccent : colors.knob}
            {...{ activeThumbColor: colors.onAccent }}
            onValueChange={() => void save({ ...settings, enabled: !settings.enabled })}
          />
        </View>
      </View>
      {hint ? <Text style={styles.muted}>{w.sellInAppHint}</Text> : null}
      {settings.enabled && !form ? (
        <View style={styles.switchRow}>
          <Text style={[styles.text, styles.shrink]}>
            {w.amounts}: {amountsText(settings.presetsGrosze)}
          </Text>
          <Button
            kind="link"
            label={t.rights.change}
            a11yLabel={`${t.rights.change}: ${w.amounts}`}
            disabled={busy}
            onPress={() => setForm(sellingForm(settings))}
          />
        </View>
      ) : null}
      {settings.enabled && form ? (
        <>
          <AmountField
            label={w.amountsField}
            value={form.amounts}
            error={wrong === 'amounts' ? w.amountsWrong : undefined}
            editable={!busy}
            onChange={(amounts) => change({ amounts })}
          />
          <AmountField
            label={`${w.min}, ${currency}`}
            value={form.min}
            error={wrong === 'min' ? w.limitsWrong : undefined}
            editable={!busy}
            onChange={(min) => change({ min })}
          />
          <AmountField
            label={`${w.max}, ${currency}`}
            value={form.max}
            error={wrong === 'max' ? w.limitsWrong : undefined}
            editable={!busy}
            onChange={(max) => change({ max })}
          />
          <Button
            label={t.rights.save}
            busy={busy}
            onPress={() => {
              const read = readSellingForm(form);
              if ('wrong' in read) return setWrong(read.wrong);
              return save({ ...read, enabled: settings.enabled });
            }}
          />
          <Button
            kind="link"
            label={t.rights.cancel}
            disabled={busy}
            onPress={() => {
              setForm(null);
              setWrong(null);
              setError('');
            }}
          />
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 14 },
  list: { gap: 10 },
  back: { alignItems: 'flex-start', marginLeft: -8, marginBottom: -8 },
  take: { marginTop: 8 },
  subheading: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  bold: { fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { color: colors.ink, fontSize: 15 },
  muted: { color: colors.muted, fontSize: 14 },
  amount: { fontSize: 44, fontWeight: '800', color: colors.ink },
  methods: { flexDirection: 'row', gap: 8 },
  stack: { gap: 8 },
  method: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.card,
  },
  methodOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  grow: { flex: 1, minWidth: 0 },
  note: { backgroundColor: colors.soft, borderRadius: 12, padding: 14 },
  field: { gap: 4 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switch: { marginLeft: 'auto' },
  wrap: { flexWrap: 'wrap' },
  // On a narrow phone the switch goes under the words, which then fit in the largest text.
  switchLabel: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 'auto',
    maxWidth: '100%',
    // The space at a line break must not hang outside the box in a browser.
    ...(Platform.OS === 'web' && ({ whiteSpace: 'normal' } as TextStyle)),
  },
  shrink: { flexShrink: 1, minWidth: 0 },
}));
