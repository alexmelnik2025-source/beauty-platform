import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import {
  ApiError,
  newRequestKey,
  parseEmail,
  type ClientApi,
  type Locale,
  type ShippingOrder,
  type ShopProduct,
} from '../api';
import { errorText, isCodeError } from '../errors';
import { LOCALE_TAGS } from '../format';
import { fill, type Dictionary } from '../i18n';
import { invalidateProductLists, marketPrice } from '../shop';
import { Button, Chip, colors, ErrorText, FieldInput } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { orderPickup, pickupSchedule, type Schedule } from './pickupOrder';
import { pickupWords } from './pickupWords';
import type { useProductLock } from './VisitProductsCard';

export function PickupTime({
  api,
  slug,
  items,
  signedIn,
  locale,
  t,
  lock,
  onDone,
  hasAlternative,
}: {
  api: ClientApi;
  slug: string;
  items: ShopProduct[];
  signedIn: boolean;
  locale: Locale;
  t: Dictionary;
  lock: ReturnType<typeof useProductLock>;
  onDone: (order: ShippingOrder) => void;
  hasAlternative: boolean;
}) {
  const words = pickupWords[locale];
  const [schedule, setSchedule] = useState<Schedule>();
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState('');
  const [pickupAt, setPickupAt] = useState('');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState('');
  const [readError, setReadError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const selected = schedule?.days.find((d) => d.date === day);
  useEffect(() => {
    const controller = new AbortController();
    setSchedule(undefined);
    setReadError('');
    withNetworkTimeout(pickupSchedule(slug, controller.signal)).then(
      (result) => {
        if (!controller.signal.aborted) setSchedule(result);
      },
      (cause) => {
        if (!controller.signal.aborted) setReadError(errorText(cause, t));
      },
    );
    return () => controller.abort();
  }, [slug, attempt, t]);

  async function submit(resend = false) {
    if (!pickupAt || !lock.acquire()) return;
    setFailure('');
    setFieldError('');
    try {
      if (!signedIn) {
        const address = parseEmail(email);
        if (!address) return setFieldError(t.signIn.badEmail);
        if (!sent || resend) {
          await withNetworkTimeout(api.shippingCode(slug, address, locale));
          setSent(address);
          setCode('');
          return;
        }
        if (!/^\d{6}$/.test(code)) return setFieldError(t.signIn.badCode);
      }
      const body = {
        pickupAt,
        locale,
        items: items.map((item) => ({ productId: item.offers[0]!.productId, quantity: 1 })),
      };
      const guest = signedIn ? undefined : { email: sent, code };
      const payload = JSON.stringify([body, guest]);
      if (retry.current?.payload !== payload) retry.current = { payload, key: newRequestKey() };
      const order = await withNetworkTimeout(orderPickup(slug, body, retry.current.key, guest));
      invalidateProductLists(api);
      onDone(order);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'INVALID_PICKUP_TIME') {
        setFailure(words.expired);
        setPickupAt('');
        setAttempt((n) => n + 1);
      } else if (isCodeError(cause)) setFieldError(t.signIn.badCode);
      else
        setFailure(
          cause instanceof ApiError && cause.code === 'OUT_OF_STOCK'
            ? t.shop.soldOut
            : errorText(cause, t),
        );
    } finally {
      lock.release();
    }
  }

  if (readError || schedule?.days.length === 0)
    return (
      <View>
        {readError && !hasAlternative ? (
          <ErrorText>{readError}</ErrorText>
        ) : (
          <Text>{readError || words.empty}</Text>
        )}
        <Button
          kind="link"
          label={t.retry}
          disabled={lock.busy}
          onPress={() => setAttempt((n) => n + 1)}
        />
      </View>
    );
  if (!schedule) return <ActivityIndicator accessibilityLabel={words.day} />;
  const dateLabel = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const total = marketPrice(
    items.reduce((sum, item) => sum + item.offers[0]!.priceGrosze, 0),
    items[0]!.offers[0]!.currency,
    locale,
  );
  const field = {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.line,
    padding: 12,
    fontSize: 16,
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ fontWeight: '600' }}>{words.day}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {schedule.days.map((d) => (
          <Chip
            key={d.date}
            pressed={d.date === day}
            disabled={lock.busy}
            label={dateLabel.format(new Date(d.date))}
            onPress={() => {
              setDay(d.date);
              setPickupAt('');
              setFailure('');
            }}
          />
        ))}
      </View>
      {selected && (
        <>
          <Text style={{ fontWeight: '600' }}>{words.time} (±15 min)</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {selected.slots.map((slot) => (
              <Chip
                key={slot.pickupAt}
                pressed={pickupAt === slot.pickupAt}
                disabled={lock.busy}
                label={slot.time}
                onPress={() => {
                  setPickupAt(slot.pickupAt);
                  setFailure('');
                }}
              />
            ))}
          </View>
        </>
      )}
      {!!pickupAt &&
        !signedIn &&
        (sent ? (
          <>
            <Text>{fill(t.signIn.sent, { email: sent })}</Text>
            <FieldInput
              style={field}
              accessibilityLabel={t.signIn.code}
              placeholder={t.signIn.code}
              value={code}
              editable={!lock.busy}
              keyboardType="number-pad"
              maxLength={6}
              error={fieldError}
              onChangeText={(value) => {
                setCode(value);
                setFieldError('');
              }}
            />
            <Button
              kind="link"
              label={t.signIn.resend}
              disabled={lock.busy}
              onPress={() => void submit(true)}
            />
            <Button
              kind="link"
              label={t.signIn.otherEmail}
              disabled={lock.busy}
              onPress={() => {
                setSent('');
                setFieldError('');
              }}
            />
          </>
        ) : (
          <FieldInput
            style={field}
            accessibilityLabel={t.signIn.email}
            placeholder={t.signIn.email}
            value={email}
            autoCapitalize="none"
            keyboardType="email-address"
            editable={!lock.busy}
            error={fieldError}
            onChangeText={(value) => {
              setEmail(value);
              setFieldError('');
            }}
          />
        ))}
      {!!pickupAt && (
        <Text style={{ fontWeight: '600' }}>{fill(t.visitProducts.total, { amount: total })}</Text>
      )}
      {!!failure && <ErrorText>{failure}</ErrorText>}
      {!!pickupAt && (
        <Button
          label={signedIn || sent ? words.submit : t.signIn.sendCode}
          disabled={lock.busy}
          onPress={() => void submit()}
        />
      )}
    </View>
  );
}
