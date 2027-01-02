import { CheckoutInfo } from './market/CheckoutInfo';
import { missingOrderEmail } from './orderWords';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
} from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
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
import { ClientMarketContext } from '../clientMarket';
import { rememberGuestOrder } from './market/guestMarket';
import { errorText, isCodeError, isNetworkError } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { basketWords } from '../locales/basketWords';
import { basketParts } from '../locales/basketParts';
import { shippingSummary } from '../locales/shippingSummary';
import { normalizePhone } from '../phone';
import { cartText, deliveryFee, invalidateProductLists } from '../shop';
import { Button, colors, Pressable, Disclosure, ErrorText, FieldInput, Heading } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

import {
  shippingFields as fields,
  invalidShippingFields,
  shippingResponseFields,
  type ShippingField as Field,
} from '../shippingFields';

import { CourierField, FieldPair } from './market/CourierField';
import { OrderSummary, type CartCheckout } from './market/OrderSummary';
import { orderFreshMs } from './ShippingOrders';
import { useProductLock } from './VisitProductsCard';
import { themedStyles } from '../theme';

type DeliveryAttempt = {
  payload: string;
  key: string;
  started: number;
  items: Pick<ShippingBody['items'][number], 'productId' | 'quantity'>[];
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

/** The order of the fields in the basket, where the salon's courier needs them. */
const cartFields: Field[] = ['name', 'street', 'postalCode', 'city', 'phone', 'email', 'code'];

/** A Polish number in the groups it is usually read in; any other stays as it is. */
function readablePhone(phone: string) {
  return phone.replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
}

function savedText(value: unknown) {
  return typeof value === 'string' ? value : '';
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
  const [addressOpen, setAddressOpen] = useState(true);
  // An address known from an earlier order is one line; a new one is asked for at once.
  const [known, setKnown] = useState(false);
  // The courier form currently submits a Polish destination only.
  const market = useContext(ClientMarketContext);
  const selection = market?.profile?.selection;
  const address =
    selection?.country === 'PL' && market?.selected?.country === 'PL' ? selection.address : null;
  const edited = useRef(false);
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
  const basket = !!cart;
  const retry = useRef<DeliveryAttempt | null>(null);
  const checking = useRef<AbortController | null>(null);
  const guestPending = !signedIn && failure?.pending;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      checking.current?.abort();
    };
  }, []);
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
      if (address && !edited.current)
        setForm((old) => ({
          ...old,
          ...address,
          phone: basket ? readablePhone(address.phone) : address.phone,
        }));
      return;
    }
    if (edited.current) return;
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
              // A pickup has no address, and its name is the number of the order.
              const last = orders.find((o) => !o.pickupAt);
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
        const phone = savedText(address?.phone ?? last?.phone ?? person.phone);
        const loaded = {
          ...initial,
          email: savedText(person.email),
          name: savedText(last?.name ?? person.name),
          phone: basket ? readablePhone(phone) : phone,
          street: savedText(address?.street ?? last?.street),
          city: savedText(address?.city ?? last?.city),
          postalCode: savedText(address?.postalCode ?? last?.postalCode),
        };
        const invalid = invalidShippingFields(loaded, false);
        const complete = invalid.every((field) => field === 'email');
        setForm(loaded);
        setKnown(complete);
        setAddressOpen(!complete);
        setLoading(false);
      })
      .catch((e) => {
        if (!signal.aborted) setLoadError({ error: e });
      })
      .finally(() => controller.abort());
    return () => controller.abort();
  }, [api, session, signedIn, attempt, basket, address]);

  useEffect(() => {
    const field = pendingFocus.current;
    if (field && !busy) {
      inputs.current[field]?.focus();
      pendingFocus.current = undefined;
    }
  }, [errors, busy]);

  function showErrors(invalid: Field[]) {
    if (invalid.some((field) => field !== 'code')) setAddressOpen(true);
    pendingFocus.current = (cart ? cartFields : invalid).find((field) => invalid.includes(field));
    setErrors(Object.fromEntries(invalid.map((field) => [field, hints[field]])));
  }

  function complete(result: ShippingOrder) {
    retry.current = null;
    invalidateProductLists(api);
    if (cart) cart.onDone(result);
    else {
      if (!signedIn && session === api.sessionId)
        void rememberGuestOrder({
          salonName: offer.salon.name,
          salonSlug: offer.salon.slug,
          ...result,
        });
      setOrder(result);
    }
  }

  async function submit(resend = false) {
    if (busy || cart?.soldOut) return;
    const email = parseEmail(form.email) ?? '';
    const phone = normalizePhone(form.phone);
    const sendCode = !signedIn && (!sent || resend);
    // The authenticated endpoint uses the session. Only guests send an email.
    const invalid = invalidShippingFields(form, !signedIn && !sendCode).filter(
      (field) => !signedIn || field !== 'email',
    );
    if (!signedIn && !sendCode && form.code === rejectedCode) return;
    showErrors(invalid);
    setFailure(null);
    if (invalid.length || (!signedIn && !email)) return;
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
          expectedShippingGrosze: fee,
          items: cart?.order.deliveryItems ?? [
            { productId: offer.productId, quantity: 1, expectedPriceGrosze: offer.priceGrosze },
          ],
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
        if (!mounted.current || api.sessionId !== session) return;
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
      if (e instanceof ApiError && e.code === 'PRICE_CHANGED') {
        invalidateProductLists(api);
        const changes = Array.isArray(e.details)
          ? e.details.flatMap((change) => {
              if (
                !Number.isSafeInteger(change?.oldPriceGrosze) ||
                !Number.isSafeInteger(change?.newPriceGrosze)
              )
                return [];
              const label =
                change.path === 'expectedShippingGrosze'
                  ? basketParts[locale].delivery
                  : change.name;
              const message = fill(basketWords[locale].priceChanged, {
                before: formatPrice(change.oldPriceGrosze, currency, locale),
                now: formatPrice(change.newPriceGrosze, currency, locale),
              });
              return [label ? label + ' · ' + message : message];
            })
          : [];
        setFailure({ message: changes.join('\n') || basketWords[locale].totalChanged });
        return;
      }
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
        <Text style={{ color: colors.plain }}>
          {productName} · {formatPrice(order.totalGrosze, order.currency, locale)}
        </Text>
        {!signedIn && <Text style={{ color: colors.plain }}>{t.shipping.emailStatus}</Text>}
        <Button label={doneLabel ?? t.shop.backToShop} onPress={onDone} />
      </ScrollView>
    );
  const words = basketParts[locale];
  // The address speaks for itself once typed, so its boxes name it only while they are empty.
  const addressHints: Partial<Record<Field, string>> = {
    street: words.street,
    postalCode: words.postalCode,
    city: labels.city,
  };
  const input = (field: Field) => {
    const inputRef = (input: ComponentRef<typeof TextInput> | null) => {
      inputs.current[field] = input;
    };
    const props: ComponentProps<typeof FieldInput> = {
      value: form[field],
      error:
        field === 'email' && emailUnavailable
          ? missingOrderEmail[locale]
          : field === 'code' && form.code === rejectedCode
            ? hints.code
            : errors[field],
      editable: !busy && !guestPending && !(signedIn && field === 'email'),
      autoCapitalize: field === 'email' ? 'none' : 'sentences',
      keyboardType:
        field === 'email'
          ? 'email-address'
          : field === 'phone'
            ? 'phone-pad'
            : field === 'code'
              ? 'number-pad'
              : 'default',
      onChangeText: (value) => {
        edited.current = true;
        setErrors((old) => ({ ...old, [field]: undefined }));
        setFailure(null);
        if (field === 'email') setSent(false);
        setForm((old) => ({
          ...old,
          ...(field === 'email' && { code: '' }),
          [field]: value,
        }));
      },
    };
    return (
      <KeyboardSafe key={field} style={{ gap: 4 }}>
        {field === 'code' && (
          <Text style={{ color: colors.plain }}>
            {fill(t.book.codeLead, { email: form.email })}
          </Text>
        )}
        {cart ? (
          <CourierField
            {...props}
            inputRef={inputRef}
            label={labels[field]}
            hint={addressHints[field]}
          />
        ) : (
          <>
            <Text style={{ color: colors.plain }}>{labels[field]}</Text>
            <FieldInput
              {...props}
              {...{ ref: inputRef }}
              accessibilityLabel={labels[field]}
              style={styles.input}
            />
          </>
        )}
      </KeyboardSafe>
    );
  };
  const emailUnavailable = signedIn && invalidShippingFields(form, false).includes('email');
  const blank = (field: Field) => !form[field].trim();
  const missing = loading
    ? undefined
    : (['street', 'postalCode', 'city'] as const).some(blank)
      ? words.addAddress
      : blank('name') || blank('phone') || (!signedIn && blank('email'))
        ? words.addDetails
        : undefined;
  const addressDisabled =
    busy ||
    (addressOpen && (!!missing || fields.some((field) => field !== 'code' && errors[field])));
  const method = (
    <>
      <Text style={{ color: colors.plain }}>
        {fill(t.shipping.courier, { price: shippingPrice })}
      </Text>
      {!!offer.shippingNote && <Text style={{ color: colors.plain }}>{offer.shippingNote}</Text>}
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
          <Text style={{ color: colors.plain }}>{t.loading}</Text>
        )
      ) : (
        <>
          {cart ? (
            <>
              {known && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    cartText[locale].address,
                    form.name,
                    form.street,
                    form.postalCode,
                    form.city,
                    form.phone,
                  ].join(', ')}
                  aria-expanded={addressOpen}
                  accessibilityState={{ expanded: addressOpen, disabled: addressDisabled }}
                  disabled={addressDisabled}
                  onPress={() => setAddressOpen(!addressOpen)}
                  style={styles.known}
                >
                  <Text style={styles.knownText}>
                    {[form.name, form.street, form.phone].filter((part) => part.trim()).join(', ')}
                  </Text>
                  <Text style={{ color: colors.plain, fontWeight: '700' }}>
                    {addressOpen ? '⌃' : '›'}
                  </Text>
                </Pressable>
              )}
              {addressOpen && (
                <>
                  {input('name')}
                  {input('street')}
                  <FieldPair>
                    {input('postalCode')}
                    {input('city')}
                  </FieldPair>
                  {input('phone')}
                  {(!signedIn || emailUnavailable) && input('email')}
                </>
              )}
              {!!offer.shippingNote && <Text style={styles.note}>{offer.shippingNote}</Text>}
              {sent && input('code')}
            </>
          ) : (
            <>
              {fields.filter((field) => field !== 'code' || sent).map(input)}
              <Text style={{ color: colors.plain }}>{t.shipping.country}</Text>
            </>
          )}
          {!cart && (
            <Disclosure label={summary.details}>
              <Text style={{ color: colors.plain }}>
                {fill(t.shipping.total, {
                  product: productPrice,
                  fee: shippingPrice,
                  total,
                })}
              </Text>
              {threshold != null && (
                <Text style={{ color: colors.plain }}>
                  {fill(t.shipping.free, { price: threshold })}
                </Text>
              )}
            </Disclosure>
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
        <View style={{ gap: 8 }}>{content}</View>
        <OrderSummary
          order={cart.order}
          locale={locale}
          delivery
          label={missing ?? (signedIn || sent ? words.order : t.signIn.sendCode)}
          disabled={
            loading ||
            !!missing ||
            cart.soldOut ||
            (!signedIn && sent && form.code === rejectedCode)
          }
          busy={busy}
          notice={cart.notice}
          hidden={cart.hidden}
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
        <Text style={{ color: colors.plain }}>{offer.salon.name}</Text>
        {content}
        <CheckoutInfo
          locale={locale}
          items={[{ name: productName ?? '', checkoutSeller: offer.checkoutSeller }]}
        />
      </ScrollView>
      {!loading && (
        <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 8 }}>
          <Text style={{ color: colors.plain, fontWeight: '700' }}>
            {fill(summary.total, { price: total })}
          </Text>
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

const styles = themedStyles(() => ({
  known: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.quiet,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  knownText: { flex: 1, fontSize: 15, color: colors.ink },
  note: { fontSize: 13, color: colors.muted },
  input: {
    minHeight: 44,
    color: colors.ink,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
}));
