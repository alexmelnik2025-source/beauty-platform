import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type RebookOffer } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';

export function offerState(offer: RebookOffer | null) {
  if (offer?.sentAt) return 'sent';
  return offer?.enabled && offer.available ? 'available' : 'hidden';
}

export function offerError(cause: unknown, t: Dictionary) {
  const words = t.visit.rebookOffer;
  if (cause instanceof ApiError && cause.status === 409) {
    switch (cause.code) {
      case 'FEATURE_OFF':
        return words.featureOff;
      case 'NOT_A_NO_SHOW':
        return words.unavailable;
      case 'ALREADY_SENT':
        return words.sent;
    }
  }
  return errorText(cause, t);
}

export function RebookOfferSection({
  api,
  orgId,
  locationId,
  id,
  t,
}: {
  api: BusinessApi;
  orgId: string;
  locationId: string;
  id: string;
  t: Dictionary;
}) {
  const [offer, setOffer] = useState<RebookOffer | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api.rebookOffer(orgId, locationId, id).then(
      (result) => {
        if (active) setOffer(result);
      },
      () => {
        if (active) setOffer(null);
      },
    );
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, id]);

  const words = t.visit.rebookOffer;
  const state = offerState(offer);
  if (state === 'hidden') return null;
  if (state === 'sent')
    return (
      <Text role="status" accessibilityLiveRegion="polite">
        {words.sent}
      </Text>
    );

  async function send() {
    setBusy(true);
    setFailure(null);
    try {
      setOffer(await api.sendRebookOffer(orgId, locationId, id));
    } catch (cause) {
      setFailure({ cause });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 6, minWidth: 0, maxWidth: '100%' }}>
      <Button kind="secondary" label={words.send} onPress={send} busy={busy} />
      <Text style={{ color: colors.muted }}>{words.hint}</Text>
      {failure && <ErrorText>{offerError(failure.cause, t)}</ErrorText>}
    </View>
  );
}
