import { useEffect, useRef, useState, type ComponentRef } from 'react';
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
} from '../api';
import { errorText, isCodeError, formFailure, type FormFailure } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { shippingSummary } from '../locales/shippingSummary';
import { normalizePhone } from '../phone';
import { deliveryFee, invalidateProductLists } from '../shop';
import { Button, colors, Disclosure, ErrorText, FieldInput, Heading } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

import {
  shippingFields as fields,
  invalidShippingFields,
  shippingResponseFields,
  type ShippingField as Field,
} from '../shippingFields';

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
}: {
  api: ClientApi;
  signedIn: boolean;
  t: Dictionary;
  locale: Locale;
  offer: ShopOffer;
  productName: string;
  onBack: () => void;
  onDone: () => void;
  doneLabel?: string;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const inputs = useRef<Partial<Record<Field, ComponentRef<typeof TextInput> | null>>>({});
  const pendingFocus = useRef<Field | undefined>(undefined);
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [loading, setLoading] = useState(signedIn);
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState(false);
  const [rejectedCode, setRejectedCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [order, setOrder] = useState<ShippingOrder | null>(null);
  const price = (amount: number) => formatPrice(amount, offer.currency, locale);
  const fee = deliveryFee(offer);
  const total = price(offer.priceGrosze + fee);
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
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    setLoadError(null);
    withNetworkTimeout(Promise.all([api.clientContact(), api.shippingOrders()]))
      .then(([person, { orders }]) => {
        if (!live) return;
        const last = orders[0];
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
        if (live) setLoadError({ error: e });
      });
    return () => {
      live = false;
    };
  }, [api, signedIn, attempt]);

  useEffect(() => {
    const field = pendingFocus.current;
    if (field && !busy) {
      inputs.current[field]?.focus();
      pendingFocus.current = undefined;
    }
  }, [errors, busy]);

  function showErrors(invalid: Field[]) {
    pendingFocus.current = invalid[0];
    setErrors(Object.fromEntries(invalid.map((field) => [field, hints[field]])));
  }

  async function submit(resend = false) {
    if (lock.current) return;
    const email = parseEmail(form.email);
    const phone = normalizePhone(form.phone);
    const sendCode = !signedIn && (!sent || resend);
    const invalid = invalidShippingFields(form, !signedIn && !sendCode);
    if (!signedIn && !sendCode && form.code === rejectedCode) return;
    showErrors(invalid);
    setFailure(null);
    if (invalid.length || !email) return;
    lock.current = true;
    setBusy(true);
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
          items: [{ productId: offer.productId, quantity: 1 }],
        };
        const guest = signedIn ? undefined : { email, code: form.code };
        const payload = JSON.stringify([body, guest]);
        if (retry.current?.payload !== payload) retry.current = { payload, key: newRequestKey() };
        const result = await withNetworkTimeout(
          api.orderDelivery(offer.salon.slug, body, retry.current.key, guest),
        );
        invalidateProductLists(api);
        setOrder(result);
      }
    } catch (e) {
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
        setFailure(formFailure(e, t, () => submit(resend), message));
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (order)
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
        <Text>{fill(t.shipping.courier, { price: price(fee) })}</Text>
        {offer.shippingNote && <Text>{offer.shippingNote}</Text>}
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
            {fields
              .filter((field) => field !== 'code' || sent)
              .map((field) => (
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
                    error={
                      field === 'code' && form.code === rejectedCode ? hints.code : errors[field]
                    }
                    editable={!busy && !(signedIn && field === 'email')}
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
              ))}
            <Text>{t.shipping.country}</Text>
            <Disclosure label={summary.details}>
              <Text>
                {fill(t.shipping.total, {
                  product: price(offer.priceGrosze),
                  fee: price(fee),
                  total,
                })}
              </Text>
              {offer.freeShippingFromGrosze != null && (
                <Text>{fill(t.shipping.free, { price: price(offer.freeShippingFromGrosze) })}</Text>
              )}
            </Disclosure>
            <FormFeedback failure={failure} retryLabel={t.retry} busy={busy} />
            {sent && (
              <Button
                kind="link"
                label={t.signIn.resend}
                disabled={busy}
                onPress={() => void submit(true)}
              />
            )}
          </>
        )}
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
