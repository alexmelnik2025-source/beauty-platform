import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  type TextInput,
  View,
} from 'react-native';
import { KeyboardSafe } from '../KeyboardSafe';
import {
  ApiError,
  newRequestKey,
  parseEmail,
  type ClientApi,
  type Locale,
  type ShopOffer,
  type ShippingOrder,
  type ShippingBody,
} from '../api';
import { errorText, isCodeError, isNetworkError } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { shippingSummary } from '../locales/shippingSummary';
import { normalizePhone } from '../phone';
import { cartText, deliveryFee, invalidateProductLists } from '../shop';
import { Button, Card, colors, Pressable, Disclosure, ErrorText, FieldInput, Heading } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

import {
  shippingFields as fields,
  invalidShippingFields,
  shippingResponseFields,
  type ShippingField as Field,
} from '../shippingFields';

import { OrderSummary, type CartCheckout } from './market/OrderSummary';
import { orderFreshMs } from './ShippingOrders';
import { useProductLock } from './VisitProductsCard';

type DeliveryAttempt = {
  payload: string;
  key: string;
  started: number;
  items: ShippingBody['items'];
  uncertain: boolean;
};

function matchesOrder(order: ShippingOrder, attempt: DeliveryAttempt) {
  return (
    order.paymentMethod === 'cod' &&
    Date.parse(order.createdAt) >= attempt.started &&
    order.items.length === attempt.items.length &&
    attempt.items.every(({ productId, quantity }) =>
      order.items.some((item) => item.productId === productId && item.quantity === quantity),
    )
  );
}

const initial = { name: '', phone: '', email: '', street: '', postalCode: '', city: '', code: '' };
export function ShippingCheckout({
  api,
  signedIn,
  t,
  locale,
  offer,
  productName,
  onBack,
  onDone,
  doneLabel,
  cart,
}: {
  api: ClientApi;
  signedIn: boolean;
  t: Dictionary;
  locale: Locale;
  offer: ShopOffer;
} & (
  | {
      cart?: never;
      productName: string;
      onBack: () => void;
      onDone: () => void;
      doneLabel?: string;
    }
  | {
      cart: CartCheckout;
      productName?: never;
      onBack?: never;
      onDone?: never;
      doneLabel?: never;
    }
)) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [addressOpen, setAddressOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const inputs = useRef<Partial<Record<Field, ComponentRef<typeof TextInput> | null>>>({});
  const pendingFocus = useRef<Field | undefined>(undefined);
  const [failure, setFailure] = useState<{
    message: string;
    resend?: boolean;
    pending?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(signedIn);
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState(false);
  const [rejectedCode, setRejectedCode] = useState<string | null>(null);
  const localLock = useProductLock();
  const lock = cart?.lock ?? localLock;
  const busy = lock.busy;
  const retry = useRef<DeliveryAttempt | null>(null);
  const checking = useRef<AbortController | null>(null);
  const guestPending = !signedIn && failure?.pending;
  useEffect(() => () => checking.current?.abort(), []);
  const [order, setOrder] = useState<ShippingOrder | null>(null);
  const fee = cart?.order.fee ?? deliveryFee(offer);
  const subtotal = cart?.order.subtotal ?? offer.priceGrosze;
  const { currency, freeShippingFromGrosze } = offer;
  const { total, productPrice, shippingPrice, threshold } = useMemo(
    () => ({
      total: formatPrice(subtotal + fee, currency, locale),
      productPrice: formatPrice(subtotal, currency, locale),
      shippingPrice: formatPrice(fee, currency, locale),
      threshold:
        freeShippingFromGrosze == null
          ? null
          : formatPrice(freeShippingFromGrosze, currency, locale),
    }),
    [subtotal, fee, currency, locale, freeShippingFromGrosze],
  );
  const summary = shippingSummary[locale];
  const labels = {
    name: t.book.name,
    phone: t.book.phone,
    email: t.book.email,
    street: t.shipping.street,
    city: t.shipping.city,
    postalCode: t.shipping.postalCode,
    code: t.signIn.code,
  };
  const hints = {
    name: t.book.badName,
    phone: t.book.badPhone,
    email: t.book.badEmail,
    code: t.signIn.badCode,
    postalCode: t.shipping.postalCode,
    city: t.shipping.invalid,
    street: t.shipping.invalid,
  };
  // Keep only successful prefill data while retrying contact, never for order reconciliation.
  const history = useRef<{
    api: ClientApi;
    session: number;
    until: number;
    last?: ShippingOrder;
  } | null>(null);
  const session = api.sessionId;
  useEffect(() => {
    if (!signedIn) {
      history.current = null;
      return;
    }
    const cached = history.current;
    const controller = new AbortController();
    const { signal } = controller;
    setLoadError(null);
    Promise.all([
      withNetworkTimeout(api.clientContact(signal)),
      cached?.api === api && cached.session === session && cached.until > Date.now()
        ? cached.last
        : withNetworkTimeout(api.shippingOrders(signal))
            .then(({ orders }) => {
              const last = orders[0];
              if (!signal.aborted)
                history.current = { api, session, until: Date.now() + orderFreshMs, last };
              return last;
            })
            .catch((error) => {
              if (error instanceof ApiError && error.status === 401) throw error;
              return undefined;
            }),
    ])
      .then(([person, last]) => {
        if (signal.aborted || api.sessionId !== session) return;
        setForm({
          ...initial,
          email: person.email,
          name: last?.name ?? person.name ?? '',
          phone: last?.phone ?? person.phone ?? '',
          street: last?.street ?? '',
          city: last?.city ?? '',
          postalCode: last?.postalCode ?? '',
        });
        setLoading(false);
      })
      .catch((e) => {
        if (!signal.aborted) setLoadError({ error: e });
      })
      .finally(() => controller.abort());
    return () => controller.abort();
  }, [api, session, signedIn, attempt]);

  useEffect(() => {
    const field = pendingFocus.current;
    if (field && !busy) {
      inputs.current[field]?.focus();
      pendingFocus.current = undefined;
    }
  }, [errors, busy]);

  function showErrors(invalid: Field[]) {
    if (cart) {
      if (invalid.includes('phone')) setPhoneOpen(true);
      if (invalid.some((field) => field !== 'phone' && field !== 'code')) setAddressOpen(true);
    }
    pendingFocus.current = invalid[0];
    setErrors(Object.fromEntries(invalid.map((field) => [field, hints[field]])));
  }

  function complete(result: ShippingOrder) {
    retry.current = null;
    invalidateProductLists(api);
    if (cart) cart.onDone(result);
    else setOrder(result);
  }

  async function submit(resend = false) {
    if (busy || cart?.soldOut) return;
    const email = parseEmail(form.email);
    const phone = normalizePhone(form.phone);
    const sendCode = !signedIn && (!sent || resend);
    const invalid = invalidShippingFields(form, !signedIn && !sendCode);
    if (!signedIn && !sendCode && form.code === rejectedCode) return;
    showErrors(invalid);
    setFailure(null);
    if (invalid.length || !email) return;
    if (!lock.acquire()) return;
    try {
      if (sendCode) {
        await withNetworkTimeout(api.shippingCode(offer.salon.slug, email, locale));
        setRejectedCode(null);
        pendingFocus.current = 'code';
        setSent(true);
        setForm((old) => ({ ...old, code: '' }));
      } else {
        const body = {
          name: form.name.trim(),
          phone,
          street: form.street.trim(),
          postalCode: form.postalCode.trim(),
          city: form.city.trim(),
          country: 'PL' as const,
          locale,
          items: cart?.order.checkoutItems ?? [{ productId: offer.productId, quantity: 1 }],
        };
        const guest = signedIn ? undefined : { email, code: form.code };
        const payload = JSON.stringify([body, guest]);
        const previous = retry.current;
        if (previous?.uncertain) {
          if (signedIn) {
            // Check the original basket even if the form has since changed.
            const controller = new AbortController();
            checking.current = controller;
            try {
              const { orders } = await withNetworkTimeout(api.shippingOrders(controller.signal));
              if (controller.signal.aborted) return;
              const existing = orders.find((order) => matchesOrder(order, previous));
              if (existing) return complete(existing);
            } finally {
              controller.abort();
            }
          } else if (previous.payload !== payload) {
            // Guests cannot look up the first request. Never issue a fresh key here.
            setFailure({ message: t.error.network, resend: false, pending: true });
            return;
          }
        }
        // A guest's unanswered order may exist already and hold the last piece itself.
        if (cart && !(await cart.confirm(true, previous?.uncertain && !signedIn))) return;
        const attempt =
          previous?.payload === payload
            ? previous
            : {
                payload,
                key: newRequestKey(),
                started: Date.now(),
                items: cart?.order.items ?? body.items,
                uncertain: false,
              };
        retry.current = attempt;
        let result: ShippingOrder;
        try {
          result = await withNetworkTimeout(
            api.orderDelivery(offer.salon.slug, body, attempt.key, guest),
          );
        } catch (error) {
          attempt.uncertain = !(error instanceof ApiError);
          throw error;
        }
        complete(result);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'OUT_OF_STOCK' && cart?.onSoldOut)
        return cart.onSoldOut();
      const editable = fields.filter(
        (field) => !(signedIn && field === 'email') && (field !== 'code' || sent),
      );
      const codeRejected = !signedIn && !sendCode && isCodeError(e);
      const invalid = codeRejected ? ['code' as const] : shippingResponseFields(e, editable);
      if (codeRejected) setRejectedCode(form.code);
      if (invalid.length) showErrors(invalid);
      else {
        const message =
          e instanceof ApiError && e.code === 'OUT_OF_STOCK' ? t.shop.soldOut : errorText(e, t);
        const pending = retry.current?.uncertain;
        setFailure({ message, pending, resend: pending || isNetworkError(e) ? resend : undefined });
      }
    } finally {
      lock.release();
    }
  }
  if (!cart && order)
    return (
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Heading>{t.shipping.done}</Heading>
        <Text>
          {productName} · {formatPrice(order.totalGrosze, order.currency, locale)}
        </Text>
        {!signedIn && <Text>{t.shipping.emailStatus}</Text>}
        <Button label={doneLabel ?? t.shop.backToShop} onPress={onDone} />
      </ScrollView>
    );
  const words = cartText[locale];
  const input = (field: Field) => (
    <KeyboardSafe key={field} style={{ gap: 4 }}>
      {field === 'code' && <Text>{fill(t.book.codeLead, { email: form.email })}</Text>}
      <Text>{labels[field]}</Text>
      <FieldInput
        {...{
          ref: (input: ComponentRef<typeof TextInput> | null) => {
            inputs.current[field] = input;
          },
        }}
        accessibilityLabel={labels[field]}
        value={form[field]}
        error={field === 'code' && form.code === rejectedCode ? hints.code : errors[field]}
        editable={!busy && !guestPending && !(signedIn && field === 'email')}
        autoCapitalize={field === 'email' ? 'none' : 'sentences'}
        keyboardType={
          field === 'email'
            ? 'email-address'
            : field === 'phone'
              ? 'phone-pad'
              : field === 'code'
                ? 'number-pad'
                : 'default'
        }
        style={styles.input}
        onChangeText={(value) => {
          setErrors((old) => ({ ...old, [field]: undefined }));
          setFailure(null);
          if (field === 'email') setSent(false);
          setForm((old) => ({
            ...old,
            ...(field === 'email' && { code: '' }),
            [field]: value,
          }));
        }}
      />
    </KeyboardSafe>
  );
  const method = (
    <>
      <Text style={cart && styles.detailText}>
        {fill(t.shipping.courier, { price: shippingPrice })}
      </Text>
      {!!offer.shippingNote && <Text style={cart && styles.detailText}>{offer.shippingNote}</Text>}
    </>
  );
  const content = (
    <>
      {!cart && method}
      {loading ? (
        loadError ? (
          <>
            <ErrorText>{errorText(loadError.error, t)}</ErrorText>
            <Button label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
          </>
        ) : (
          <Text>{t.loading}</Text>
        )
      ) : (
        <>
          {cart ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={words.address}
                aria-expanded={addressOpen}
                accessibilityState={{ expanded: addressOpen }}
                disabled={busy}
                onPress={() => setAddressOpen(!addressOpen)}
                style={styles.detail}
              >
                <Text style={styles.rowTitle}>
                  {words.address} {addressOpen ? '⌃' : '›'}
                </Text>
                <Text style={styles.detailText}>
                  {[form.street, form.postalCode, form.city].filter(Boolean).join(', ') ||
                    words.addAddress}
                </Text>
              </Pressable>
              {addressOpen && (
                <>
                  {fields.filter((field) => field !== 'phone' && field !== 'code').map(input)}
                  <Text>{t.shipping.country}</Text>
                </>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.phone}
                aria-expanded={phoneOpen}
                accessibilityState={{ expanded: phoneOpen }}
                disabled={busy}
                onPress={() => setPhoneOpen(!phoneOpen)}
                style={[styles.detail, styles.separator]}
              >
                <Text style={styles.rowTitle}>
                  {labels.phone} {phoneOpen ? '⌃' : '›'}
                </Text>
                <Text style={styles.detailText}>{form.phone || words.forCourier}</Text>
              </Pressable>
              {phoneOpen && input('phone')}
              <View style={[styles.detail, styles.separator]}>
                <Text style={styles.rowTitle}>{words.delivery}</Text>
                {method}
              </View>
              {sent && input('code')}
            </>
          ) : (
            <>
              {fields.filter((field) => field !== 'code' || sent).map(input)}
              <Text>{t.shipping.country}</Text>
            </>
          )}
          {!cart && (
            <Disclosure label={summary.details}>
              <Text>
                {fill(t.shipping.total, {
                  product: productPrice,
                  fee: shippingPrice,
                  total,
                })}
              </Text>
              {threshold != null && <Text>{fill(t.shipping.free, { price: threshold })}</Text>}
            </Disclosure>
          )}
          {!!cart && threshold != null && (
            <Text>{fill(t.shipping.free, { price: threshold })}</Text>
          )}
          {/* Bind retry to the current basket, including any quantity edits after the error. */}
          <FormFeedback
            failure={
              failure?.resend !== undefined
                ? { message: failure.message, retry: () => submit(failure.resend) }
                : failure
            }
            retryLabel={t.retry}
            busy={busy}
          />
          {sent && (
            <Button
              kind="link"
              label={t.signIn.resend}
              disabled={busy || guestPending}
              onPress={() => void submit(true)}
            />
          )}
        </>
      )}
    </>
  );
  if (cart)
    return (
      <>
        <Card>
          <View style={{ gap: 10 }}>{content}</View>
        </Card>
        <OrderSummary
          order={cart.order}
          locale={locale}
          delivery
          label={signedIn || sent ? cartText[locale].ship : t.signIn.sendCode}
          disabled={
            loading || busy || cart.soldOut || (!signedIn && sent && form.code === rejectedCode)
          }
          notice={cart.notice}
          submit={() => void submit()}
        />
      </>
    );
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      keyboardVerticalOffset={keyboardOffset}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scroll}
        onLayout={() => {
          // The screen starts inside the safe area, but iOS keyboard frames use screen coordinates.
          if (Platform.OS === 'ios' && scroll.current) {
            setKeyboardOffset(scroll.current.getBoundingClientRect().top);
          }
        }}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 12 }}
      >
        <Button kind="link" label={t.salon.back} disabled={busy} onPress={onBack} />
        <Heading>{productName}</Heading>
        <Text>{offer.salon.name}</Text>
        {content}
      </ScrollView>
      {!loading && (
        <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 8 }}>
          <Text style={{ fontWeight: '700' }}>{fill(summary.total, { price: total })}</Text>
          <Button
            label={signedIn || sent ? t.shipping.submit : t.signIn.sendCode}
            busy={busy}
            disabled={!signedIn && sent && form.code === rejectedCode}
            onPress={() => void submit()}
          />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  detail: { minHeight: 44, justifyContent: 'center', gap: 4 },
  rowTitle: { fontWeight: '600' },
  detailText: { color: colors.muted },
  separator: { borderTopWidth: 1, borderColor: colors.line, paddingTop: 10 },
  input: {
    minHeight: 44,
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
});
