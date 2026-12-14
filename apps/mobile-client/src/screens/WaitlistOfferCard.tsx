import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, ClientWaitlistEntry, Locale } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, FieldInput } from '../ui';
import { answerOffer, minutesLeft, offerTitle } from '../waitlistOffer';
import { waitlistOfferWords } from './waitlistOfferWords';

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
  const offer = entry.offer!;
  const words = waitlistOfferWords[locale];
  const [left, setLeft] = useState(() => minutesLeft(offer.expiresAt));
  const [phone, setPhone] = useState('');
  const [badPhone, setBadPhone] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setLeft(minutesLeft(offer.expiresAt)), 1000);
    return () => clearInterval(timer);
  }, [offer.expiresAt]);
  useEffect(() => {
    if (!left && !busy) onResult('offerGone');
  }, [left, busy, onResult]);
  async function respond(action: 'confirm' | 'decline') {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const result = await answerOffer(api, entry, action, phone);
      if (result === 'badPhone') setBadPhone(true);
      else onResult(result);
    } catch (error) {
      if (!api.signedIn) onSessionEnded();
      else setFailure(errorText(error, t));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontWeight: '700' }}>{offerTitle(offer, entry.salon.timezone, locale)}</Text>
      <Text>
        {fill(words.offerLeft, { min: String(left) })} · {offer.staffName}
      </Text>
      {offer.needsPhone && (
        <FieldInput
          accessibilityLabel={t.book.phone}
          placeholder={t.book.phone}
          keyboardType="phone-pad"
          autoComplete="tel"
          value={phone}
          error={badPhone ? t.book.badPhone : undefined}
          onChangeText={(value) => {
            setPhone(value);
            setBadPhone(false);
          }}
          style={{
            minHeight: 44,
            padding: 8,
            borderWidth: 1,
            borderRadius: 8,
            borderColor: colors.line,
          }}
        />
      )}
      {failure ? <ErrorText>{failure}</ErrorText> : null}
      <Button
        label={words.confirm}
        disabled={busy || !left}
        onPress={() => void respond('confirm')}
      />
      <Button
        kind="secondary"
        label={words.decline}
        disabled={busy || !left}
        onPress={() => void respond('decline')}
      />
    </View>
  );
}
