import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, type BusinessApi, type RebookOffer } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';

const section = { gap: 6, minWidth: 0, maxWidth: '100%' } as const;

export function offerState(offer: RebookOffer | null) {
  if (offer?.sentAt) return 'sent';
  return offer?.enabled && offer.available ? 'available' : 'hidden';
}

// Date.parse alone accepts a bare year and normalizes dates such as February 31.
function isSentAt(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

// Only an explicit null confirms that the offer has not been sent.
function checkedOffer(offer: RebookOffer) {
  if (isSentAt(offer?.sentAt)) return offer;
  if (
    offer?.sentAt === null &&
    typeof offer.enabled === 'boolean' &&
    typeof offer.available === 'boolean'
  )
    return offer;
  throw new Error('Incomplete rebooking status');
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
  return errorText(cause, t) || t.error.network;
}

type Props = {
  api: BusinessApi;
  orgId: string;
  locationId: string;
  id: string;
  t: Dictionary;
};
export function RebookOfferSection(props: Props) {
  return <VisitOffer key={`${props.orgId}/${props.locationId}/${props.id}`} {...props} />;
}

// A reopened card must wait for the previous card's send before reading its status.
const pendingSends = new WeakMap<BusinessApi, Map<string, Promise<void>>>();

function VisitOffer({ api, orgId, locationId, id, t }: Props) {
  const visitKey = JSON.stringify([orgId, locationId, id]);
  const [attempt, setAttempt] = useState(0);
  const [alreadySent, setAlreadySent] = useState(false);
  const [loaded, setLoaded] = useState<{ offer: RebookOffer; isActive: () => boolean } | null>(
    null,
  );
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setLoaded(null);
    setFailure(null);
    setBusy(false);
    const pending = pendingSends.get(api)?.get(visitKey);
    const load = () =>
      api
        .rebookOffer(orgId, locationId, id)
        .then(checkedOffer)
        .then(
          (result) => {
            if (active) setLoaded({ offer: result, isActive: () => active });
          },
          (cause) => {
            if (!active || (cause instanceof ApiError && [403, 404].includes(cause.status))) return;
            setFailure({ cause });
          },
        );
    if (pending)
      void pending.then(() => {
        if (active) void load();
      });
    else void load();
    return () => {
      active = false;
    };
  }, [api, orgId, locationId, id, attempt, visitKey]);

  const words = t.visit.rebookOffer;
  const state = offerState(loaded?.offer ?? null);
  if (state === 'hidden')
    return failure ? (
      <View style={section}>
        <ErrorText>{offerError(failure.cause, t)}</ErrorText>
        <Button
          kind="secondary"
          label={t.retry}
          a11yLabel={`${t.retry} · ${words.send}`}
          onPress={() => {
            setFailure(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    ) : null;
  if (alreadySent || state === 'sent')
    return (
      <Text
        style={{ color: colors.text, maxWidth: '100%' }}
        role="status"
        accessibilityLiveRegion="polite"
      >
        {words.sent}
      </Text>
    );

  async function send() {
    if (!loaded?.isActive()) return;
    const sends = pendingSends.get(api) ?? new Map<string, Promise<void>>();
    if (sends.has(visitKey)) return;
    pendingSends.set(api, sends);
    const operation = submit();
    sends.set(visitKey, operation);
    try {
      await operation;
    } finally {
      sends.delete(visitKey);
    }
  }

  async function submit() {
    if (!loaded) return;
    setBusy(true);
    setFailure(null);
    try {
      const result = checkedOffer(await api.sendRebookOffer(orgId, locationId, id));
      if (!result.sentAt) throw new Error('Unconfirmed rebooking offer');
      if (loaded.isActive()) setLoaded({ ...loaded, offer: result });
    } catch (cause) {
      if (!loaded.isActive()) return;
      if (cause instanceof ApiError && cause.status === 409 && cause.code === 'ALREADY_SENT') {
        setAlreadySent(true);
      } else if (
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408
      ) {
        setFailure({ cause });
      } else {
        // A lost response can hide a successful send. Check before allowing another POST.
        try {
          const current = checkedOffer(await api.rebookOffer(orgId, locationId, id));
          if (!loaded.isActive()) return;
          setLoaded({ ...loaded, offer: current });
          if (offerState(current) === 'available') setFailure({ cause });
        } catch (checkError) {
          if (!loaded.isActive()) return;
          setLoaded(null);
          setFailure({ cause: checkError });
        }
      }
    } finally {
      if (loaded.isActive()) setBusy(false);
    }
  }

  return (
    <View style={section}>
      <Button kind="secondary" label={words.send} onPress={send} busy={busy} />
      <Text style={{ color: colors.muted }}>{words.hint}</Text>
      {failure && <ErrorText>{offerError(failure.cause, t)}</ErrorText>}
    </View>
  );
}
