import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  newRequestKey,
  parseEmail,
  type ClientApi,
  type Locale,
  type ShopOffer,
  type ShippingOrder,
} from '../api';
import { errorText, isCodeError, validationField } from '../errors';
import { formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { normalizePhone } from '../phone';
import { deliveryFee, invalidateProductLists } from '../shop';
import { Button, colors, ErrorText, FieldInput, Heading } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

const initial = { name: '', phone: '', email: '', street: '', postalCode: '', city: '', code: '' };
type Field = keyof typeof initial;
const fields: Field[] = ['name', 'phone', 'email', 'street', 'postalCode', 'city', 'code'];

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
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState(signedIn);
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [order, setOrder] = useState<ShippingOrder | null>(null);
  const price = (amount: number) => formatPrice(amount, offer.currency, locale);
  const fee = deliveryFee(offer);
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
    setFailure('');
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
        if (live) setFailure(errorText(e, t));
      });
    return () => {
      live = false;
    };
  }, [api, signedIn, attempt, t]);

  async function submit(resend = false) {
    if (lock.current) return;
    const email = parseEmail(form.email);
    const phone = normalizePhone(form.phone);
    const sendCode = !signedIn && (!sent || resend);
    const invalid: Partial<Record<Field, string>> = {};
    if (!form.name.trim() || form.name.trim().length > 100) invalid.name = hints.name;
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) invalid.phone = hints.phone;
    if (!email || email.length > 254) invalid.email = hints.email;
    if (!form.street.trim() || form.street.trim().length > 200) invalid.street = hints.street;
    if (!/^\d{2}-\d{3}$/.test(form.postalCode.trim())) invalid.postalCode = hints.postalCode;
    if (!form.city.trim() || form.city.trim().length > 100) invalid.city = hints.city;
    if (!signedIn && !sendCode && !/^\d{6}$/.test(form.code)) invalid.code = hints.code;
    setErrors(invalid);
    setFailure('');
    if (Object.keys(invalid).length || !email) return;
    lock.current = true;
    setBusy(true);
    try {
      if (sendCode) {
        await withNetworkTimeout(api.shippingCode(offer.salon.slug, email, locale));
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
      const field = isCodeError(e) ? 'code' : validationField(e, fields);
      if (field) setErrors({ [field]: hints[field] });
      else
        setFailure(
          e instanceof ApiError && e.code === 'OUT_OF_STOCK' ? t.shop.soldOut : errorText(e, t),
        );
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
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 12 }}
    >
      <Button kind="link" label={t.salon.back} disabled={busy} onPress={onBack} />
      <Heading>{productName}</Heading>
      <Text>{offer.salon.name}</Text>
      <Text>{fill(t.shipping.courier, { price: price(fee) })}</Text>
      {offer.shippingNote && <Text>{offer.shippingNote}</Text>}
      {loading ? (
        failure ? (
          <>
            <ErrorText>{failure}</ErrorText>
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
              <View key={field} style={{ gap: 4 }}>
                {field === 'code' && <Text>{fill(t.book.codeLead, { email: form.email })}</Text>}
                <Text>{labels[field]}</Text>
                <FieldInput
                  accessibilityLabel={labels[field]}
                  value={form[field]}
                  error={errors[field]}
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
                  style={{
                    color: colors.ink,
                    borderWidth: 1,
                    borderColor: colors.line,
                    borderRadius: 8,
                    padding: 12,
                    fontSize: 16,
                  }}
                  onChangeText={(value) => {
                    setErrors((old) => ({ ...old, [field]: undefined }));
                    setFailure('');
                    if (field === 'email') setSent(false);
                    setForm((old) => ({
                      ...old,
                      ...(field === 'email' && { code: '' }),
                      [field]: value,
                    }));
                  }}
                />
              </View>
            ))}
          <Text>{t.shipping.country}</Text>
          <Text>
            {fill(t.shipping.total, {
              product: price(offer.priceGrosze),
              fee: price(fee),
              total: price(offer.priceGrosze + fee),
            })}
          </Text>
          {failure && <ErrorText>{failure}</ErrorText>}
          <Button
            label={signedIn || sent ? t.shipping.submit : t.signIn.sendCode}
            busy={busy}
            onPress={() => void submit()}
          />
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
  );
}
