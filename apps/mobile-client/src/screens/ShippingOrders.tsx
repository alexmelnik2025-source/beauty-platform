import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { ClientApi, ShippingOrder, Locale } from '../api';
import { errorText } from '../errors';
import { formatPrice } from '../format';
import type { Dictionary } from '../i18n';
import { trackingLink } from '../shop';
import { Button, Card, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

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
        onPress={() => setOpen((value) => !value)}
      />
      {open && (
        <>
          {failure && <ErrorText>{failure}</ErrorText>}
          {!failure && !orders && <Text>{t.loading}</Text>}
          {orders?.length === 0 && <Text>{t.shipping.empty}</Text>}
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
                {order.status === 'shipped' && (
                  <>
                    <Text>
                      {carrier} {order.trackingNumber}
                    </Text>
                    {tracking && (
                      <Button
                        kind="link"
                        label={t.shipping.tracking}
                        onPress={() =>
                          void Linking.openURL(tracking).catch((e) => setFailure(errorText(e, t)))
                        }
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
              onPress={() => setAttempt((n) => n + 1)}
            />
          )}
        </>
      )}
    </View>
  );
}
