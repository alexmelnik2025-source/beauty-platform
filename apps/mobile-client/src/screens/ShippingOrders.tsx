import { memo, useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { ClientApi, ShippingOrder, Locale } from '../api';
import { errorText } from '../errors';
import { formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { pickupMessage } from './pickupWords';
import { trackingLink } from '../shop';
import { Button, Card, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { colors, useTheme } from '../theme';

export const orderFreshMs = 30_000;
// Compare the full JSON payload, including details used only when opening a ticket.
export function reuseOrders<T extends ShippingOrder>(previous: T[], incoming: T[]) {
  if (!previous.length || previous === incoming) return incoming;
  const byId = new Map(previous.map((order) => [order.id, order]));
  let same = previous.length === incoming.length;
  const rows = incoming.map((order, index) => {
    const old = byId.get(order.id);
    const row =
      old && (old === order || JSON.stringify(old) === JSON.stringify(order)) ? old : order;
    if (row !== previous[index]) same = false;
    return row;
  });
  return same ? previous : rows;
}

export function TrackingAction({ url, number, t }: { url: string; number: string; t: Dictionary }) {
  const opening = useRef(false);
  const [failure, setFailure] = useState('');
  async function open() {
    if (opening.current) return;
    opening.current = true;
    try {
      await Linking.openURL(url);
      setFailure('');
    } catch (error) {
      setFailure(errorText(error, t));
    } finally {
      opening.current = false;
    }
  }
  const label = failure ? t.retry : t.shipping.tracking;
  return (
    <View>
      {failure ? <ErrorText>{failure}</ErrorText> : null}
      <Button kind="link" label={label} a11yLabel={label + ': ' + number} onPress={open} />
    </View>
  );
}

export function carrierName(carrier: ShippingOrder['carrier'], t: Dictionary) {
  if (typeof carrier !== 'string') return undefined;
  const code = carrier.trim().toLowerCase();
  if (code === 'poczta_polska') return 'Poczta Polska';
  if (code === 'inpost') return 'InPost';
  // Keep carrier names and abbreviations (DPD, DHL), but never print snake_case keys.
  if (code === 'other' || code.includes('_')) return t.shipping.other;
  return carrier.trim().toUpperCase();
}

const orderStatuses: ShippingOrder['status'][] = [
  'new',
  'accepted',
  'shipped',
  'delivered',
  'cancelled',
];

function isReadableOrder(order: ShippingOrder) {
  return (
    typeof order?.id === 'string' &&
    order.id.trim() !== '' &&
    orderStatuses.includes(order.status) &&
    Number.isSafeInteger(order.totalGrosze) &&
    order.totalGrosze >= 0 &&
    typeof order.currency === 'string' &&
    /^[a-z]{3}$/i.test(order.currency) &&
    (order.carrier == null || typeof order.carrier === 'string') &&
    (order.trackingNumber == null || typeof order.trackingNumber === 'string') &&
    (order.pickupAt == null || typeof order.pickupAt === 'string') &&
    (order.salonName == null || typeof order.salonName === 'string') &&
    Array.isArray(order.items) &&
    order.items.length > 0 &&
    order.items.every(
      (item) =>
        typeof item?.name === 'string' &&
        item.name.trim() !== '' &&
        Number.isSafeInteger(item.quantity) &&
        item.quantity > 0,
    )
  );
}

const ShippingRow = memo(function ShippingRow({
  order,
  t,
  locale,
}: {
  order: ShippingOrder;
  t: Dictionary;
  locale: Locale;
}) {
  useTheme();
  const tracking = trackingLink(order.carrier, order.trackingNumber);
  return (
    <Card>
      <Text style={{ color: colors.plain }}>
        {order.items.map((item) => item.name + ' × ' + item.quantity).join(', ')}
      </Text>
      <Text style={{ color: colors.plain }}>
        {t.shipping[order.status]} · {formatPrice(order.totalGrosze, order.currency, locale)}
      </Text>
      {order.pickupAt && (
        <Text style={{ color: colors.plain }}>
          {order.salonName} · {pickupMessage(order, locale)}
        </Text>
      )}
      {order.status === 'shipped' && (
        <>
          <Text style={{ color: colors.plain }}>
            {carrierName(order.carrier, t)} {order.trackingNumber}
          </Text>
          {tracking && order.trackingNumber && (
            <TrackingAction key={tracking} url={tracking} number={order.trackingNumber} t={t} />
          )}
        </>
      )}
    </Card>
  );
});

export function ShippingOrders({
  api,
  t,
  locale,
}: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
}) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const session = api.sessionId;
  const [rows, setOrders] = useState<ShippingOrder[] | null>(null);
  const [failure, setFailure] = useState('');
  const [snapshot, setSnapshot] = useState<{
    api: ClientApi;
    session: number;
    attempt: number;
    until: number;
  } | null>(null);
  const previous = snapshot?.api === api && snapshot.session === session ? snapshot : null;
  const orders = previous ? rows : null;
  const [loading, setLoading] = useState(false);
  const dictionary = useRef(t);
  useEffect(() => {
    dictionary.current = t;
  }, [t]);
  useEffect(() => {
    if (!open) return;

    if (previous && previous.attempt === attempt && Date.now() < previous.until) return;
    const request = new AbortController();
    setFailure('');
    setLoading(orders !== null);
    withNetworkTimeout(api.shippingOrders(request.signal))
      .then((result) => {
        if (request.signal.aborted || api.sessionId !== session) return;
        if (!Array.isArray(result?.orders) || !result.orders.every(isReadableOrder)) {
          throw new TypeError('Invalid shipping orders response');
        }
        const next = reuseOrders(orders ?? [], result.orders);
        setLoading(false);
        setSnapshot({ api, session, attempt, until: Date.now() + orderFreshMs });
        setOrders(next);
      })
      .catch((e) => {
        if (!request.signal.aborted && api.sessionId === session) {
          setLoading(false);
          setFailure(errorText(e, dictionary.current));
        }
        request.abort();
      });
    return () => request.abort();
  }, [open, api, session, attempt, previous, orders]);
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="secondary"
        label={t.shipping.orders}
        expanded={open}
        onPress={() => {
          setFailure('');
          setOpen(!open);
        }}
      />
      {open && (
        <>
          {failure && <ErrorText>{failure}</ErrorText>}
          {!failure && !orders && <Text style={{ color: colors.plain }}>{t.loading}</Text>}
          {!failure && orders?.length === 0 && (
            <Text style={{ color: colors.plain }} role="status">
              {t.shipping.empty}
            </Text>
          )}
          {orders?.map((order) => (
            <ShippingRow key={order.id} order={order} t={t} locale={locale} />
          ))}
          {(failure || orders) && (
            <Button
              kind="link"
              disabled={loading}
              label={failure ? t.retry : t.visits.refresh}
              onPress={() => setAttempt(attempt + 1)}
            />
          )}
        </>
      )}
    </View>
  );
}
