import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Text, type TextInput, View } from 'react-native';
import type { ClientApi, ClientWaitlistEntry, Locale } from '../api';
import { errorText, isNetworkError } from '../errors';
import { formatDay, parseInstant } from '../format';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, FieldInput } from '../ui';
import { answerOffer, minutesLeft, offerTitle } from '../waitlistOffer';
import { waitlistOfferWords } from './waitlistOfferWords';
import { clockText } from '../us';

export type OfferResult = 'confirm' | 'decline' | 'offerGone';

export function WaitlistOfferCard({
  entry,
  api,
  t,
  locale,
  onResult,
  onSessionEnded,
}: {
  entry: ClientWaitlistEntry;
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onResult: (result: OfferResult) => void;
  onSessionEnded: () => void;
}) {
  const { offer: slot } = entry;
  const offer =
    slot &&
    entry.salon &&
    Number.isFinite(parseInstant(slot.date + 'T00:00:00Z')) &&
    typeof slot.time === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)
      ? slot
      : null;
  const expiresAt = offer?.expiresAt ?? '';
  const words = waitlistOfferWords[locale];
  const [left, setLeft] = useState(() => minutesLeft(expiresAt));
  const phoneInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [phone, setPhone] = useState('');
  const [badPhone, setBadPhone] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown; action: 'confirm' | 'decline' }>();
  const [busy, setBusy] = useState(false);
  const sending = useRef<symbol | null>(null);
  const title = useMemo(
    () => (offer ? offerTitle(offer, entry.salon.timezone, locale) : ''),
    [offer, entry.salon?.timezone, locale],
  );
  const expired = useEffectEvent(() => onResult('offerGone'));
  useEffect(() => {
    setBusy(false);
    setFailure(undefined);
    setBadPhone(false);
    setPhone('');
    let timer: ReturnType<typeof setTimeout>;
    let displayed: number | undefined;
    const deadline = parseInstant(expiresAt);
    function tick() {
      const ms = deadline - Date.now();
      const remaining = Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 60000)) : 0;
      if (remaining !== displayed) {
        displayed = remaining;
        setLeft(remaining);
      }
      if (!remaining) return;
      // Detect wall-clock jumps promptly, but update React only when the label changes.
      timer = setTimeout(tick, Math.min(1000, ms - (remaining - 1) * 60000));
    }
    tick();
    return () => {
      clearTimeout(timer);
      sending.current = null;
    };
  }, [api, entry.id, offer?.date, offer?.time, offer?.staffName, expiresAt]);
  useEffect(() => {
    if (!left) expired();
  }, [left]);
  useEffect(() => {
    if (badPhone && !busy) phoneInput.current?.focus();
  }, [badPhone, busy]);
  async function respond(action: 'confirm' | 'decline') {
    if (sending.current) return;
    if (!minutesLeft(expiresAt)) {
      setLeft(0);
      return;
    }
    const request = Symbol();
    sending.current = request;
    const active = () => sending.current === request && minutesLeft(expiresAt) > 0;
    setBusy(true);
    setFailure(undefined);
    setBadPhone(false);
    try {
      const result = await answerOffer(api, entry, action, phone, active);
      if (!active()) return;
      if (result === 'badPhone') setBadPhone(true);
      else onResult(result);
    } catch (error) {
      if (!active()) return;
      if (!api.signedIn) onSessionEnded();
      else setFailure({ cause: error, action });
    } finally {
      if (active()) {
        sending.current = null;
        setBusy(false);
      }
    }
  }
  if (!offer || !left) return null;
  const retry = failure && isNetworkError(failure.cause) ? failure.action : undefined;
  const confirmLabel = retry === 'confirm' ? t.retry + ': ' + words.confirm : words.confirm;
  const declineLabel = retry === 'decline' ? t.retry + ': ' + words.decline : words.decline;
  const actionLabel = (label: string) =>
    Platform?.OS === 'web'
      ? undefined
      : `${label}: ${entry.salon.name}, ${formatDay(offer.date, locale, entry.salon.timezone)}, ${clockText(offer.time, locale, entry.salon.timezone)}`;
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.plain, fontWeight: '700' }}>{title}</Text>
      <Text style={{ color: colors.plain }} accessibilityLiveRegion="polite">
        {fill(words.offerLeft, { min: String(left) })}
        {offer.staffName ? ` · ${offer.staffName}` : ''}
      </Text>
      {offer.needsPhone && (
        <FieldInput
          {...{ ref: phoneInput }}
          accessibilityLabel={t.book.phone}
          placeholder={t.book.phone}
          placeholderTextColor={colors.muted}
          keyboardType="phone-pad"
          autoComplete="tel"
          editable={!busy}
          value={phone}
          error={badPhone ? t.book.badPhone : undefined}
          onChangeText={(value) => {
            setPhone(value);
            if (failure?.action === 'confirm') setFailure(undefined);
            setBadPhone(false);
          }}
          style={{
            minHeight: 44,
            fontSize: 17,
            color: colors.ink,
            padding: 8,
            borderWidth: 1,
            borderRadius: 8,
            borderColor: colors.line,
          }}
        />
      )}
      {failure ? <ErrorText>{errorText(failure.cause, t)}</ErrorText> : null}
      <Button
        label={confirmLabel}
        a11yLabel={actionLabel(confirmLabel)}
        disabled={busy || !left}
        onPress={() => void respond('confirm')}
      />
      <Button
        kind="secondary"
        label={declineLabel}
        a11yLabel={actionLabel(declineLabel)}
        disabled={busy || !left}
        onPress={() => void respond('decline')}
      />
    </View>
  );
}
