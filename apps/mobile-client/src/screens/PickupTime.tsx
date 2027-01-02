import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { ApiError, newRequestKey, parseEmail, type ClientApi, type Locale } from '../api';
import { errorText, isCodeError } from '../errors';
import { salonTag } from '../format';
import { clockText } from '../us';
import { fill, type Dictionary } from '../i18n';
import { basketParts } from '../locales/basketParts';
import { invalidateProductLists, cartText } from '../shop';
import { Button, Chip, Pressable, colors, ErrorText, FieldInput } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { marketOrders, orderPickup, pickupSchedule, type Schedule } from './pickupOrder';
import { useAnnounceSelection } from './booking/useAnnounceSelection';
import { pickupWords } from './pickupWords';
import { OrderSummary, type CartCheckout } from './market/OrderSummary';
import { pickupMoment, TimeRow } from './market/BasketFooter';

export function PickupTime({
  api,
  order,
  signedIn,
  locale,
  t,
  lock,
  onDone,
  onSoldOut,
  confirm,
  soldOut,
  notice,
  hidden,
}: CartCheckout & {
  api: ClientApi;
  signedIn: boolean;
  locale: Locale;
  t: Dictionary;
}) {
  const slug = order.offer.salon.slug;
  const words = basketParts[locale];
  const [pickupAt, setPickupAt] = useState('');
  const [timezone, setTimezone] = useState('');
  const [rejectedDay, setRejectedDay] = useState('');
  const [revision, reload] = useState(0);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [code, setCode] = useState('');
  const [failure, setFailure] = useState('');
  const [rejectedCode, setRejectedCode] = useState<string | null>(null);
  const blocked = !signedIn && !!sent && code === rejectedCode;
  const [fieldError, setFieldError] = useState('');
  const pending = useRef<{
    key: string;
    payload: string;
    uncertain: boolean;
    started: number;
    pickupAt: string;
    items: typeof order.items;
  } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function complete(result: Awaited<ReturnType<typeof orderPickup>>) {
    pending.current = null;
    invalidateProductLists(api);
    onDone(result);
  }
  async function submit(resend = false) {
    if (!pickupAt || soldOut || (blocked && !resend) || !lock.acquire()) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setFailure('');
    setFieldError('');
    try {
      if (!signedIn) {
        const address = parseEmail(email);
        if (!address) return setFieldError(t.signIn.badEmail);
        if (!sent || resend) {
          await withNetworkTimeout(api.shippingCode(slug, address, locale));
          if (signal.aborted) return;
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
        items: order.checkoutItems,
      };
      const guest = signedIn ? undefined : { email: sent, code };
      const payload = JSON.stringify([body, guest]);
      const previous = pending.current;
      if (signedIn && previous?.uncertain) {
        const { orders } = await withNetworkTimeout(marketOrders(signal));
        if (signal.aborted) return;
        const existing = orders.find(
          (o) =>
            o.paymentMethod === 'at_salon' &&
            o.salonSlug === slug &&
            Date.parse(o.createdAt) >= previous.started &&
            o.pickupAt &&
            Date.parse(o.pickupAt) === Date.parse(previous.pickupAt) &&
            o.items.length === previous.items.length &&
            previous.items.every(({ productId, quantity }) =>
              o.items.some((item) => item.productId === productId && item.quantity === quantity),
            ),
        );
        if (existing) return complete(existing);
      }
      if (!(await confirm(false, previous?.uncertain && !signedIn)) || signal.aborted) return;
      // An empty history can race the original POST. Keep the key even after edits.
      const attempt =
        previous?.uncertain || previous?.payload === payload
          ? previous
          : {
              payload,
              uncertain: false,
              key: newRequestKey(),
              started: Date.now(),
              pickupAt,
              items: order.items,
            };
      let result;
      try {
        result = await withNetworkTimeout(orderPickup(slug, body, attempt.key, guest));
      } catch (error) {
        attempt.uncertain =
          !(error instanceof ApiError) ||
          error.code === 'REQUEST_IN_PROGRESS' ||
          error.code === 'IDEMPOTENCY_KEY_REUSED';
        pending.current = attempt;
        throw error;
      }
      if (!signal.aborted) complete(result);
    } catch (cause) {
      if (signal.aborted) return;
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
      controller.abort();
      active.current = null;
      lock.release();
    }
  }

  const field = {
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.line,
    padding: 12,
    fontSize: 16,
    color: colors.plain,
  };
  return (
    <>
      <View style={{ gap: 10 }}>
        <PickupPicker
          key={revision}
          initialDay={rejectedDay}
          onUnavailable={() => setPickupAt('')}
          expired={revision > 0}
          initialOpen={revision > 0}
          slug={slug}
          locale={locale}
          t={t}
          busy={lock.busy}
          pickupAt={pickupAt}
          onChange={(value, day, zone) => {
            setRejectedDay(day);
            setTimezone(zone);
            setPickupAt(value);
            setFailure('');
          }}
          row={({ expanded, onPress }) => (
            <TimeRow
              locale={locale}
              salon={order.offer.salon.name}
              value={pickupAt ? pickupMoment(pickupAt, timezone, locale) : undefined}
              expanded={expanded}
              disabled={lock.busy}
              onPress={onPress}
            />
          )}
        />
        {!!pickupAt &&
          !signedIn &&
          (sent ? (
            <>
              <Text style={{ color: colors.plain }}>{fill(t.signIn.sent, { email: sent })}</Text>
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
      </View>
      <OrderSummary
        order={order}
        locale={locale}
        label={!pickupAt ? words.chooseTime : signedIn || sent ? words.order : t.signIn.sendCode}
        disabled={!pickupAt || blocked || soldOut}
        busy={lock.busy}
        notice={notice}
        hidden={hidden}
        submit={() => void submit()}
      />
    </>
  );
}

export function PickupPicker({
  slug,
  locale,
  t,
  busy,
  pickupAt,
  onChange,
  onUnavailable,
  expired: rejected,
  initialOpen,
  initialDay = '',
  row,
}: {
  slug: string;
  locale: Locale;
  t: Dictionary;
  busy: boolean;
  pickupAt: string;
  onChange: (value: string, day: string, timezone: string) => void;
  onUnavailable?: () => void;
  initialDay?: string;
  expired: boolean;
  initialOpen: boolean;
  /** One line with the chosen time instead of the heading; the times are read when it opens. */
  row?: (press: { expanded: boolean; onPress: () => void }) => ReactNode;
}) {
  const labels = cartText[locale];
  const [readError, setReadError] = useState('');
  const [expanded, setExpanded] = useState(initialOpen);
  const words = pickupWords[locale];
  const [schedule, setSchedule] = useState<Schedule>();
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState(initialDay);
  const [expired, setExpired] = useState(rejected);

  const selectedInstant = Date.parse(pickupAt);
  const isSelected = (slot: { pickupAt: string }) => Date.parse(slot.pickupAt) === selectedInstant;
  const selected = schedule?.days.find((d) =>
    row && !day ? d.slots.some(isSelected) : d.date === day,
  );
  const needed = !row || expanded;
  const checkSelection = useEffectEvent((result: Schedule) => {
    if (!pickupAt || !onUnavailable) return;
    const available = result.days.some((d) => d.slots.some(isSelected));
    if (!available) {
      setExpired(true);
      onUnavailable();
    }
  });
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    setSchedule(undefined);
    setReadError('');
    withNetworkTimeout(pickupSchedule(slug, controller.signal)).then(
      (result) => {
        if (controller.signal.aborted) return;
        checkSelection(result);
        setSchedule({ ...result, days: result.days.filter((d) => d.slots.length > 0) });
      },
      (cause) => {
        if (controller.signal.aborted) return;
        controller.abort();
        setReadError(errorText(cause, t));
      },
    );
    return () => controller.abort();
  }, [slug, attempt, t, needed]);

  const dateLabel = new Intl.DateTimeFormat(salonTag(locale, schedule?.timezone), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const chosen = selected?.slots.find(isSelected);
  const clock = (time: string) => clockText(time, locale, schedule?.timezone);
  const selection = selected
    ? [dateLabel.format(new Date(selected.date)), chosen && clock(chosen.time)]
        .filter(Boolean)
        .join(' · ')
    : '';
  useAnnounceSelection(row ? '' : selection);
  return (
    <>
      {row ? (
        row({ expanded, onPress: () => setExpanded(!expanded) })
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded, disabled: busy }}
          aria-expanded={expanded}
          accessibilityLabel={labels.when}
          accessibilityValue={selection ? { text: selection } : undefined}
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
          <Text style={{ color: colors.plain, fontWeight: '600' }}>
            {labels.when} {expanded ? '⌃' : '›'}
          </Text>
          <Text aria-live="polite" style={{ color: colors.muted }}>
            {selected && chosen ? selection : words.day + ' · ' + words.time} ({words.margin})
          </Text>
        </Pressable>
      )}
      {expired && <ErrorText>{words.expired}</ErrorText>}
      {needed && (readError || schedule?.days.length === 0) ? (
        <View>
          {readError ? (
            <ErrorText>{readError}</ErrorText>
          ) : (
            <Text style={{ color: colors.plain }}>{words.empty}</Text>
          )}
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
            <Text style={{ color: colors.plain, fontWeight: '600' }}>{words.day}</Text>
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 6 }}
            >
              {schedule.days.map((d) => (
                <Chip
                  key={d.date}
                  pressed={d === selected}
                  disabled={busy}
                  label={dateLabel.format(new Date(d.date))}
                  onPress={() => {
                    setDay(d.date);
                    setExpired(false);
                    onChange('', d.date, schedule.timezone);
                  }}
                />
              ))}
            </ScrollView>
            {selected && (
              <>
                <Text style={{ color: colors.plain, fontWeight: '600' }}>
                  {words.time} ({words.margin})
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {selected.slots.map((slot) => (
                    <Chip
                      key={slot.pickupAt}
                      pressed={isSelected(slot)}
                      disabled={busy}
                      label={clock(slot.time)}
                      onPress={() => {
                        setExpired(false);
                        onChange(slot.pickupAt, selected.date, schedule.timezone);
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
