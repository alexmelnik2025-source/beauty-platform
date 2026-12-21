import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { ApiError, newRequestKey, parseEmail, type ClientApi, type Locale } from '../api';
import { errorText, isCodeError } from '../errors';
import { LOCALE_TAGS } from '../format';
import { fill, type Dictionary } from '../i18n';
import { invalidateProductLists, cartText } from '../shop';
import { Button, Card, Chip, Pressable, colors, ErrorText, FieldInput } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { orderPickup, pickupSchedule, type Schedule } from './pickupOrder';
import { pickupWords } from './pickupWords';
import { OrderSummary, type CartCheckout } from './market/OrderSummary';
import { Address } from './market/MarketProduct';

export function PickupTime({
  api,
  order,
  signedIn,
  locale,
  t,
  lock,
  onDone,
  onSoldOut,
}: CartCheckout & {
  api: ClientApi;
  signedIn: boolean;
  locale: Locale;
  t: Dictionary;
}) {
  const slug = order.offer.salon.slug;
  const labels = cartText[locale];
  const words = pickupWords[locale];
  const [pickupAt, setPickupAt] = useState('');
  const [revision, reload] = useState(0);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState('');
  const [rejectedCode, setRejectedCode] = useState<string | null>(null);
  const blocked = !signedIn && !!sent && code === rejectedCode;
  const [fieldError, setFieldError] = useState('');
  const retry = useRef<{ payload: string; key: string } | null>(null);
  async function submit(resend = false) {
    if (!pickupAt || (blocked && !resend) || !lock.acquire()) return;
    setFailure('');
    setFieldError('');
    try {
      if (!signedIn) {
        const address = parseEmail(email);
        if (!address) return setFieldError(t.signIn.badEmail);
        if (!sent || resend) {
          await withNetworkTimeout(api.shippingCode(slug, address, locale));
          setSent(address);
          setRejectedCode(null);
          setCode('');
          return;
        }
        if (!/^\d{6}$/.test(code)) return setFieldError(t.signIn.badCode);
      }
      const body = {
        pickupAt,
        locale,
        items: order.items,
      };
      const guest = signedIn ? undefined : { email: sent, code };
      const payload = JSON.stringify([body, guest]);
      if (retry.current?.payload !== payload) retry.current = { payload, key: newRequestKey() };
      const result = await withNetworkTimeout(orderPickup(slug, body, retry.current.key, guest));
      invalidateProductLists(api);
      onDone(result);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'INVALID_PICKUP_TIME') {
        setPickupAt('');
        reload((n) => n + 1);
      } else if (cause instanceof ApiError && cause.code === 'OUT_OF_STOCK' && onSoldOut)
        onSoldOut();
      else if (!signedIn && sent && !resend && isCodeError(cause)) setRejectedCode(code);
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

  const field = {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.line,
    padding: 12,
    fontSize: 16,
  };
  return (
    <View style={{ gap: 10 }}>
      <Card>
        <Text style={{ fontWeight: '600' }}>{labels.point}</Text>
        <Address api={api} locale={locale} offer={order.offer} />
        <PickupPicker
          key={revision}
          expired={revision > 0}
          initialOpen={revision > 0}
          slug={slug}
          locale={locale}
          t={t}
          busy={lock.busy}
          pickupAt={pickupAt}
          onChange={(value) => {
            setPickupAt(value);
            setFailure('');
          }}
        />
        <Text style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, marginTop: 6 }}>
          {labels.payment}
        </Text>
      </Card>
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
              error={blocked ? t.signIn.badCode : fieldError}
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
      {!!failure && <ErrorText>{failure}</ErrorText>}
      <OrderSummary
        order={order}
        locale={locale}
        label={signedIn || sent || !pickupAt ? words.submit : t.signIn.sendCode}
        disabled={lock.busy || !pickupAt || blocked}
        submit={() => void submit()}
      />
    </View>
  );
}

export function PickupPicker({
  slug,
  locale,
  t,
  busy,
  pickupAt,
  onChange,
  expired: rejected,
  initialOpen,
}: {
  slug: string;
  locale: Locale;
  t: Dictionary;
  busy: boolean;
  pickupAt: string;
  onChange: (value: string) => void;
  expired: boolean;
  initialOpen: boolean;
}) {
  const labels = cartText[locale];
  const [readError, setReadError] = useState('');
  const [expanded, setExpanded] = useState(initialOpen);
  const words = pickupWords[locale];
  const [schedule, setSchedule] = useState<Schedule>();
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState('');
  const expired = rejected && !day;

  const selected = schedule?.days.find((d) => d.date === day);
  useEffect(() => {
    const controller = new AbortController();
    setSchedule(undefined);
    setReadError('');
    withNetworkTimeout(pickupSchedule(slug, controller.signal)).then(
      (result) => {
        if (!controller.signal.aborted)
          setSchedule({ ...result, days: result.days.filter((d) => d.slots.length > 0) });
      },
      (cause) => {
        if (!controller.signal.aborted) setReadError(errorText(cause, t));
      },
    );
    return () => controller.abort();
  }, [slug, attempt, t]);

  const dateLabel = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const chosen = selected?.slots.find((slot) => slot.pickupAt === pickupAt);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        accessibilityLabel={labels.when}
        accessibilityValue={
          chosen && selected
            ? { text: dateLabel.format(new Date(selected.date)) + ' · ' + chosen.time }
            : undefined
        }
        aria-invalid={expired}
        disabled={busy}
        onPress={() => setExpanded(!expanded)}
        style={{
          borderTopWidth: 1,
          borderColor: expired ? colors.danger : colors.line,
          paddingVertical: 10,
          marginTop: 6,
          justifyContent: 'center',
          gap: 3,
        }}
      >
        <Text style={{ fontWeight: '600' }}>
          {labels.when} {expanded ? '⌃' : '›'}
        </Text>
        <Text style={{ color: colors.muted }}>
          {selected && chosen
            ? dateLabel.format(new Date(selected.date)) + ' · ' + chosen.time
            : words.day + ' · ' + words.time}{' '}
          (±15 min)
        </Text>
      </Pressable>
      {expired && <ErrorText>{words.expired}</ErrorText>}
      {readError || schedule?.days.length === 0 ? (
        <View>
          {readError ? <ErrorText>{readError}</ErrorText> : <Text>{words.empty}</Text>}
          <Button
            kind="link"
            label={t.retry}
            disabled={busy}
            onPress={() => setAttempt((n) => n + 1)}
          />
        </View>
      ) : (
        expanded &&
        (!schedule ? (
          <ActivityIndicator accessibilityLabel={words.day} />
        ) : (
          <>
            <Text style={{ fontWeight: '600' }}>{words.day}</Text>
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 6 }}
            >
              {schedule.days.map((d) => (
                <Chip
                  key={d.date}
                  pressed={d.date === day}
                  disabled={busy}
                  label={dateLabel.format(new Date(d.date))}
                  onPress={() => {
                    setDay(d.date);
                    onChange('');
                  }}
                />
              ))}
            </ScrollView>
            {selected && (
              <>
                <Text style={{ fontWeight: '600' }}>{words.time} (±15 min)</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {selected.slots.map((slot) => (
                    <Chip
                      key={slot.pickupAt}
                      pressed={pickupAt === slot.pickupAt}
                      disabled={busy}
                      label={slot.time}
                      onPress={() => {
                        onChange(slot.pickupAt);
                        setExpanded(false);
                      }}
                    />
                  ))}
                </View>
              </>
            )}
          </>
        ))
      )}
    </>
  );
}
