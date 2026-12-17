import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientAppointment,
  type Locale,
  type ShopOffer,
  type ShippingOrder,
  type ShopProduct,
} from '../api';
import { errorText } from '../errors';
import { formatMoment } from '../format';
import { fill, type Dictionary } from '../i18n';
import { marketPrice, cartText, invalidateProductLists, marketText, nextVisitAt } from '../shop';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { pickupGroups } from './pickupOrder';
import { PickupTime } from './PickupTime';
import { pickupMessage } from './pickupWords';
import { reserveOne, useProductLock } from './VisitProductsCard';

export function PickupButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: colors.ink,
        borderRadius: 32,
        paddingVertical: 14,
        paddingHorizontal: 18,
        justifyContent: 'center',
        opacity: disabled || pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ textAlign: 'center', color: colors.card, fontSize: 16, fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

async function pickupChoices(api: ClientApi, items: ShopProduct[], signedIn: boolean) {
  const visits = new Map<string, ClientAppointment>();
  const pickup = new Map<string, string>();
  if (signedIn) {
    const [upcoming, past] = await Promise.all([
      api.appointments('upcoming'),
      api.appointments('past'),
    ]);
    const salons = new Set(items.flatMap((item) => item.offers.map((o) => o.salon.slug)));
    for (const slug of salons) {
      const next = nextVisitAt(upcoming.items, slug);
      if (next) visits.set(slug, next);
    }
    const wanted = new Set(items.flatMap((item) => item.offers.map((o) => o.productId)));
    for (const visit of past.items) {
      if (visit.status !== 'completed' || !salons.has(visit.salon.slug)) continue;
      const used = await api.usedProducts(visit.id);
      for (const product of used.products) {
        if (wanted.has(product.id) && product.available && !product.pickupStatus) {
          pickup.set(product.id, visit.id);
          wanted.delete(product.id);
        }
      }
      if (!wanted.size) break;
    }
  }
  return { visits, pickup };
}

export function CartPickup(props: {
  api: ClientApi;
  items: ShopProduct[];
  signedIn: boolean;
  locale: Locale;
  t: Dictionary;
  onReserved: (id: string) => void;
  onSoldOut: (id: string, offerId: string) => void;
  onBack: () => void;
  onBookWith?: (salon: ShopOffer['salon'], id: string) => void;
}) {
  const { api, items, signedIn, locale, t } = props;
  const labels = cartText[locale];
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof pickupChoices>>>();
  const [error, setError] = useState('');
  const [order, setOrder] = useState<ShippingOrder>();
  const [done, setDone] = useState(new Map<string, string>());
  const [unavailable, setUnavailable] = useState(new Set<string>());
  const lock = useProductLock();
  const pending = useRef(new Map<string, ReturnType<typeof reserveOne>>());
  useEffect(() => {
    let live = true;
    setError('');
    withNetworkTimeout(pickupChoices(api, items, signedIn)).then(
      (result) => {
        if (live) setChoices(result);
      },
      // A failure to read optional visit actions must not block pickup.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [api, items, signedIn]);

  async function submit(rows: ShopProduct[], visit?: ClientAppointment) {
    if (!choices || !lock.acquire()) return;
    setError('');
    try {
      for (const item of rows) {
        const offer = item.offers[0]!;
        try {
          if (visit) {
            const previous = pending.current.get(item.id);
            const reserve = previous ?? reserveOne(api, visit.id, offer.productId);
            pending.current.set(item.id, reserve);
            const result = await reserve(Boolean(previous));
            if (result.available.some((p) => p.id === offer.productId && !p.available))
              props.onSoldOut(item.id, offer.productId);
          } else {
            await api.orderPickup(choices.pickup.get(offer.productId)!, offer.productId);
          }
        } catch (cause) {
          if (cause instanceof ApiError && cause.code === 'OUT_OF_STOCK') {
            props.onSoldOut(item.id, offer.productId);
            setUnavailable((old) => new Set(old).add(item.id));
          }
          throw cause;
        }
        props.onReserved(item.id);
        const message = visit
          ? fill(t.shop.reserved, { when: formatMoment(visit.start, visit.timezone, locale) })
          : t.visitProducts.pickupOrdered;
        setDone((old) => new Map(old).set(item.id, message));
      }
    } catch (cause) {
      setError(errorText(cause, t));
    } finally {
      invalidateProductLists(api);
      lock.release();
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Button
        kind="link"
        label={marketText[locale].cart}
        disabled={lock.busy}
        onPress={props.onBack}
      />
      <Heading>{labels.pickup}</Heading>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {Array.from(pickupGroups(items), ([slug, group]) => {
        const salon = group[0]!.offers[0]!.salon;
        const visit = choices?.visits.get(slug);
        const remaining = group.filter(
          (item) => !done.has(item.id) && item.offers[0]?.available && !unavailable.has(item.id),
        );
        const eligible = remaining.filter(
          (item) => choices?.pickup.has(item.offers[0]!.productId) && !pending.current.has(item.id),
        );
        return (
          <Card key={slug}>
            <Heading>{salon.name}</Heading>
            {group.map((item) => (
              <View key={item.id}>
                <Text>{item.name}</Text>
                {item.offers[0]?.variantLabel && (
                  <Text>
                    {marketPrice(item.offers[0].priceGrosze, item.offers[0].currency, locale)}
                  </Text>
                )}
                {done.has(item.id) ? (
                  <Text role="status">{done.get(item.id)}</Text>
                ) : !remaining.includes(item) ? (
                  <Text>{t.shop.soldOut}</Text>
                ) : null}
              </View>
            ))}
            {order ? (
              <>
                <Text role="status">{pickupMessage(order, locale)}</Text>
                <Text>#{order.id.slice(0, 8).toUpperCase()}</Text>
              </>
            ) : (
              remaining.length > 0 &&
              !remaining.some((item) => pending.current.has(item.id)) && (
                <PickupTime
                  api={api}
                  signedIn={signedIn}
                  items={remaining}
                  slug={slug}
                  t={t}
                  locale={locale}
                  lock={lock}
                  hasAlternative={!!visit || !!eligible.length}
                  onDone={(result) => {
                    setOrder(result);
                    setError('');
                    for (const item of remaining) props.onReserved(item.id);
                  }}
                />
              )
            )}
            {!order &&
              props.onBookWith &&
              choices &&
              !visit &&
              !eligible.length &&
              remaining.length === 1 && (
                <Button
                  kind="secondary"
                  disabled={lock.busy}
                  label={t.shop.bookAndPickUp}
                  onPress={() => props.onBookWith?.(salon, remaining[0]!.offers[0]!.productId)}
                />
              )}
            {!order && visit && remaining.length > 0 && (
              <PickupButton
                disabled={lock.busy}
                label={labels.visit + ' · ' + formatMoment(visit.start, visit.timezone, locale)}
                onPress={() => void submit(remaining, visit)}
              />
            )}
            {!order && eligible.length > 0 && (
              <PickupButton
                disabled={lock.busy}
                label={
                  labels.hold +
                  (eligible.length < remaining.length
                    ? ' · ' + eligible.map((item) => item.name).join(', ')
                    : '')
                }
                onPress={() => void submit(eligible)}
              />
            )}
          </Card>
        );
      })}
    </ScrollView>
  );
}
