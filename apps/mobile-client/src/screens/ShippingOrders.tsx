import { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { ClientApi, ShippingOrder, Locale } from '../api';
import { errorText } from '../errors';
import { formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { pickupMessage } from './pickupWords';
import { trackingLink } from '../shop';
import { Button, Card, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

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
  const [orders, setOrders] = useState<ShippingOrder[] | null>(null);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailure('');
    setOrders(null);
    withNetworkTimeout(api.shippingOrders())
      .then((result) => {
        if (live) setOrders(result.orders);
      })
      .catch((e) => {
        if (live) setFailure(errorText(e, t));
      });
    return () => {
      live = false;
    };
  }, [open, api, t, attempt]);
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="secondary"
        label={t.shipping.orders}
        expanded={open}
        onPress={() => {
          setOrders(null);
          setFailure('');
          setOpen(!open);
        }}
      />
      {open && (
        <>
          {failure && <ErrorText>{failure}</ErrorText>}
          {!failure && !orders && <Text>{t.loading}</Text>}
          {orders?.length === 0 && <Text role="status">{t.shipping.empty}</Text>}
          {orders?.map((order) => {
            const tracking = trackingLink(order.carrier, order.trackingNumber);
            const carrier =
              order.carrier === 'other'
                ? t.shipping.other
                : order.carrier === 'poczta_polska'
                  ? 'Poczta Polska'
                  : order.carrier === 'inpost'
                    ? 'InPost'
                    : order.carrier?.toUpperCase();
            return (
              <Card key={order.id}>
                <Text>
                  {order.items.map((item) => item.name + ' × ' + item.quantity).join(', ')}
                </Text>
                <Text>
                  {t.shipping[order.status]} ·{' '}
                  {formatPrice(order.totalGrosze, order.currency, locale)}
                </Text>
                {order.pickupAt && (
                  <Text>
                    {order.salonName} · {pickupMessage(order, locale)}
                  </Text>
                )}
                {order.status === 'shipped' && (
                  <>
                    <Text>
                      {carrier} {order.trackingNumber}
                    </Text>
                    {tracking && order.trackingNumber && (
                      <TrackingAction
                        key={tracking}
                        url={tracking}
                        number={order.trackingNumber}
                        t={t}
                      />
                    )}
                  </>
                )}
              </Card>
            );
          })}
          {(failure || orders) && (
            <Button
              kind="link"
              label={failure ? t.retry : t.visits.refresh}
              onPress={() => setAttempt(attempt + 1)}
            />
          )}
        </>
      )}
    </View>
  );
}
