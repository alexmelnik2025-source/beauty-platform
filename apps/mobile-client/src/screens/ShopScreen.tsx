import { Sizes, Gallery } from './market/Variants';
import { OldPrice } from './market/OldPrice';
import { memo, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import type {
  ClientApi,
  ClientAppointment,
  ClientAppointmentList,
  Locale,
  ShopOffer,
  ShopProduct,
} from '../api';
import { ApiError } from '../api';
import { API_URL } from '../config';
import { errorText } from '../errors';
import { formatMoment } from '../format';
import { fill, type Dictionary } from '../i18n';
import { recentSalonsStore } from '../storage';
import { withNetworkTimeout } from '../withNetworkTimeout';
import {
  sizeName,
  deliveryFee,
  clientMarket,
  setQuantity,
  recentReads,
  type Basket,
  markOfferSoldOut,
  nextVisitAt,
  marketPrice,
} from '../shop';
import { ProductActionButton, reserveOne, useProductLock } from './VisitProductsCard';
import { Button, Card, Chip, colors, ErrorText, Heading } from '../ui';

import { MarketTabs, MarketOrders, OrderTicket, useMarketOrders } from './MarketOrders';
import { visitCopy } from '../locales/visitCopy';
import { CartPickup } from './CartPickup';
import { MarketCatalog, initialCatalog } from './market/MarketCatalog';
import { MarketProduct } from './market/MarketProduct';
import { cardId, groupProducts, type StockItem } from './market/catalog';
import { useSavedProducts } from './market/useSavedProducts';
import { ShippingCheckout } from './ShippingCheckout';

const photoUri = (id: string) => `${API_URL}/v1/public/photos/${encodeURIComponent(id)}`;

export function ShopScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  signedIn: boolean;
  onOpenSalon: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
}) {
  const { api, t, locale } = props;
  const orders = useMarketOrders(props.signedIn, t);
  const [showOrders, setShowOrders] = useState(false);
  const [ticketId, setTicketId] = useState('');
  const ticket = orders.rows.find((o) => o.id === ticketId);
  const tabs = {
    t,
    locale,
    count: orders.count,
    onCart: () => setSheet({}),
    onOrders: () => {
      setShowOrders(true);
      void orders.refresh?.();
    },
  };
  const [catalog, setCatalog] = useState(initialCatalog);
  const saved = useSavedProducts();
  const [items, setItems] = useState<StockItem[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [basket, setBasket] = useState<Basket>(new Map());
  const [sheet, setSheet] = useState<{ courier?: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items.find((product) => product.id === openId);
  const detail = useMemo(
    () => open && groupProducts(items.filter((row) => cardId(row) === cardId(open)))[0],
    [items, open],
  );
  // Stream the first load, but keep the last snapshot intact during retries.
  const hasSnapshot = useEffectEvent(() => items.length > 0);
  const loaded = useEffectEvent((rows: StockItem[]) => {
    const fresh = new Map(rows.map((row) => [row.id, row]));
    const retained = items.filter(
      (row) => !fresh.has(row.id) && (basket.has(row.id) || row.id === openId),
    );
    setItems([...rows, ...retained]);
    // Missing stock is inconclusive (e.g. a salon returned 404).
    setBasket(
      (current) =>
        new Map([...current].filter(([id]) => fresh.get(id)?.offers[0]?.available !== false)),
    );
  });
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailure(null);
    const refresh = hasSnapshot();
    withNetworkTimeout(
      recentSalonsStore.get().then((recent) =>
        clientMarket(api, recent, props.signedIn, controller.signal, (rows) => {
          if (!refresh && !controller.signal.aborted) setItems(rows);
        }),
      ),
    )
      .then((rows) => {
        if (controller.signal.aborted) return;
        loaded(rows);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setFailure(error);
        setBusy(false);
        controller.abort();
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [api, props.signedIn, attempt]);

  function add(offer: ShopOffer, courier = false) {
    setBasket((current) =>
      current.has(offer.productId) ? current : setQuantity(current, offer.productId, 1),
    );
    setSheet(courier ? { courier: offer.salon.slug } : {});
  }

  return (
    <>
      <View
        style={{ flex: 1 }}
        aria-hidden={!!sheet}
        importantForAccessibility={sheet ? 'no-hide-descendants' : 'auto'}
      >
        {ticket ? (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 48 }}>
            <Button
              kind="link"
              label={'‹ ' + visitCopy[locale].ordersTab}
              onPress={() => setTicketId('')}
            />
            {orders.failure && <ErrorText>{orders.failure}</ErrorText>}
            <OrderTicket
              order={ticket}
              signedIn={props.signedIn}
              t={t}
              locale={locale}
              onChange={orders.update}
              onRefresh={orders.refresh}
            />
          </ScrollView>
        ) : showOrders ? (
          <MarketOrders
            {...tabs}
            back={() => {
              setShowOrders(false);
              setTicketId('');
            }}
            data={orders}
            open={(o) => setTicketId(o.id)}
          />
        ) : open && detail ? (
          <MarketProduct
            key={open.id}
            api={api}
            t={t}
            locale={locale}
            product={detail}
            initialOfferId={open.id}
            basket={basket}
            saved={saved.ids.includes(cardId(open))}
            onSave={() => saved.toggle(cardId(open))}
            onAdd={add}
            onDelivery={(offer) => add(offer, true)}
            onOpenSalon={props.onOpenSalon}
            onBack={() => setOpenId(null)}
          />
        ) : (
          <MarketCatalog
            tabs={<MarketTabs {...tabs} />}
            t={t}
            locale={locale}
            items={items}
            busy={busy}
            failure={failure}
            state={catalog}
            onChange={setCatalog}
            basket={basket}
            saved={saved.ids}
            onSave={saved.toggle}
            onOpen={(product) => setOpenId(product.offers[0]?.productId ?? null)}
            onToggle={(id) =>
              setBasket((current) => setQuantity(current, id, current.has(id) ? 0 : 1))
            }
            onCart={() => setSheet({})}
            // While the modal is open the catalogue must not enable the root tab swipe.
            onBack={sheet ? () => setSheet(null) : props.onBack}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        )}
      </View>
      {sheet && (
        <CartPickup
          orderData={orders}
          onOrder={orders.update}
          onOrders={() => {
            setSheet(null);
            setOpenId(null);
            setTicketId('');
            setShowOrders(true);
            void orders.refresh?.();
          }}
          api={api}
          t={t}
          locale={locale}
          signedIn={props.signedIn}
          items={items}
          basket={basket}
          initialCourier={sheet.courier}
          onChange={setBasket}
          onClose={() => setSheet(null)}
          onSoldOut={(id) => {
            setBasket((current) => setQuantity(current, id, 0));
            setItems((rows) =>
              rows.map((row) => (row.id === id ? markOfferSoldOut(row, id) : row)),
            );
          }}
          onOpen={(id) => {
            setShowOrders(false);
            setTicketId('');
            setOpenId(id);
            setSheet(null);
          }}
        />
      )}
    </>
  );
}

/**
 * One product: its picture and description, and the salons where the client picks it up.
 * Signed in with a visit ahead at a salon, its offer leads with "Odbiorę przy wizycie · <date>":
 * one tap puts one piece aside for that visit (paid at the salon, taken back in "Moje wizyty").
 * Without a visit there, "Zapisz się i odbierz" opens the salon's booking and the product is put
 * aside right after the visit is booked.
 */
export function ProductView(props: {
  onOrdered: (offer: ShopOffer) => void;
  onSoldOut: (productId: string, offerId: string) => void;
  visitReads: ReturnType<typeof recentReads<ClientAppointmentList>>;
  product: Pick<
    ShopProduct,
    'id' | 'name' | 'offers' | 'description' | 'photoId' | 'photoIds' | 'brand'
  >;
  backLabel?: string;
  api: ClientApi;
  signedIn: boolean;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  onOpenSalon?: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
}) {
  const { product: p, api, t, locale } = props;
  const [visits, setVisits] = useState<ClientAppointment[] | null>(null);
  const [visitsError, setVisitsError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [size, selectSize] = useState(p.id);
  const selected = p.offers.find((o) => o.productId === size) ?? p.offers[0];
  const visibleOffers = selected?.variantLabel ? [selected] : p.offers;
  const photo = selected?.variantPhotoId ?? p.photoId;
  const [delivery, setDelivery] = useState<ShopOffer | null>(null);
  const needsVisits = props.signedIn && p.offers.some((offer) => offer.available);

  useEffect(() => {
    if (!needsVisits) return;
    let live = true;
    setVisits(null);
    setVisitsError('');
    props.visitReads
      .read(api, 'upcoming', () => withNetworkTimeout(api.appointments('upcoming')))
      .then((res) => live && setVisits(res.items))
      .catch((e) => live && setVisitsError(errorText(e, t)));
    return () => {
      live = false;
    };
  }, [api, needsVisits, props.visitReads, attempt, t]);

  if (delivery)
    return (
      <ShippingCheckout
        api={api}
        signedIn={props.signedIn}
        t={t}
        locale={locale}
        offer={delivery}
        productName={sizeName(p.name, delivery)}
        onBack={() => setDelivery(null)}
        onDone={() => props.onOrdered(delivery)}
        doneLabel={props.backLabel}
      />
    );
  const visitStatus = (
    <>
      {needsVisits && visits === null && !visitsError ? (
        <ActivityIndicator accessibilityLabel={t.visits.upcoming} color={colors.ink} />
      ) : null}
      {needsVisits && visitsError ? (
        <View>
          <ErrorText>{visitsError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
    </>
  );
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={props.backLabel ?? t.shop.backToShop} onPress={props.onBack} />
      </View>
      {p.photoIds && p.photoIds.length > 1 ? (
        <Gallery key={size} ids={p.photoIds} name={p.name} initial={photo} />
      ) : photo ? (
        <Image
          source={{ uri: photoUri(photo) }}
          style={styles.photo}
          accessible
          accessibilityLabel={p.name}
        />
      ) : null}
      <Heading>{p.name}</Heading>
      <Sizes offers={p.offers} current={selected} choose={selectSize} soldOut={t.shop.soldOut} />
      {p.brand ? <Text style={styles.text}>{p.brand}</Text> : null}
      {p.description ? <Text style={styles.body}>{p.description}</Text> : null}
      <Text role="heading" aria-level={2} style={styles.subheading}>
        {visibleOffers.some((o) => o.fulfillment?.includes('shipping'))
          ? t.shipping.method
          : t.shop.where}
      </Text>
      {!visibleOffers.some((o) => o.fulfillment?.includes('shipping')) && (
        <Text style={styles.small}>{t.shop.pickup}</Text>
      )}
      {visitStatus}
      {p.offers.length === 0 && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {visibleOffers.map((o) => (
        <OfferRow
          key={o.productId}
          onDelivery={setDelivery}
          offer={o}
          productId={p.id}
          onSoldOut={props.onSoldOut}
          productName={sizeName(p.name, o)}
          visitsKnown={!props.signedIn || visits !== null}
          visit={props.signedIn && o.available && visits ? nextVisitAt(visits, o.salon.slug) : null}
          api={api}
          locale={locale}
          t={t}
          onOpenSalon={props.onOpenSalon}
          onBookWith={props.onBookWith}
        />
      ))}
    </ScrollView>
  );
}

const OfferRow = memo(function OfferRow({
  offer: o,
  onDelivery,
  productId,
  onSoldOut,
  productName,
  visitsKnown,
  visit,
  api,
  locale,
  t,
  onOpenSalon,
  onBookWith,
}: {
  offer: ShopOffer;
  onDelivery: (offer: ShopOffer) => void;
  productId: string;
  onSoldOut: (productId: string, offerId: string) => void;
  productName: string;
  visitsKnown: boolean;
  visit: ClientAppointment | null;
  api: ClientApi;
  locale: Locale;
  t: Dictionary;
  onOpenSalon?: (salon: { slug: string; name: string }) => void;
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
}) {
  const [reservedFor, setReservedFor] = useState('');
  const [address, setAddress] = useState('');
  useEffect(() => {
    if (o.salon.addressLine || o.salon.city) return;
    const controller = new AbortController();
    api.salon(o.salon.slug, { locale, signal: controller.signal }).then(
      (salon) => {
        if (!controller.signal.aborted)
          setAddress([salon.addressLine, salon.city].filter(Boolean).join(', '));
      },
      () => {},
    );
    return () => controller.abort();
  }, [api, locale, o.salon]);
  const lock = useProductLock();
  const reserve = visit ? reserveOne(api, visit.id, o.productId) : null;
  const when = visit ? formatMoment(visit.start, visit.timezone, locale) : '';
  const reserveLabel = fill(t.shop.reserve, { when });
  return (
    <Card>
      <View style={styles.offerTop}>
        <Text style={[styles.name, styles.offerSalon]}>{o.salon.name}</Text>
        <View>
          <OldPrice offer={o} locale={locale} />
          <Text style={styles.price}>{marketPrice(o.priceGrosze, o.currency, locale)}</Text>
        </View>
      </View>
      <Text style={styles.small}>
        {[o.salon.addressLine, o.salon.city].filter(Boolean).join(', ') || address}
      </Text>
      {!o.available && !reservedFor && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {o.available && o.fulfillment?.includes('shipping') && (
        <View style={styles.group}>
          <Chip label={t.shipping.pickup} pressed onPress={() => {}} />
          <Chip
            label={fill(t.shipping.courier, {
              price: marketPrice(deliveryFee(o), o.currency, locale),
            })}
            pressed={false}
            onPress={() => onDelivery(o)}
          />
          {o.freeShippingFromGrosze != null && (
            <Text>
              {fill(t.shipping.free, {
                price: marketPrice(o.freeShippingFromGrosze, o.currency, locale),
              })}
            </Text>
          )}
        </View>
      )}
      {reservedFor ? (
        <Text accessibilityRole="alert" style={styles.done}>
          {fill(t.shop.reserved, { when: reservedFor })}
        </Text>
      ) : reserve ? (
        <View style={{ marginTop: 8 }}>
          <ProductActionButton
            api={api}
            t={t}
            lock={lock}
            label={reserveLabel}
            a11yLabel={`${reserveLabel}, ${productName}: ${o.salon.name}`}
            action={async (retry) => {
              try {
                const result = await reserve(retry);
                if (result.available.some((item) => item.id === o.productId && !item.available)) {
                  onSoldOut(productId, o.productId);
                }
                setReservedFor(when);
              } catch (error) {
                if (!(error instanceof ApiError && error.code === 'OUT_OF_STOCK')) throw error;
                onSoldOut(productId, o.productId);
              }
            }}
          />
        </View>
      ) : o.available && visitsKnown ? (
        <View style={{ marginTop: 8 }}>
          <Button
            kind="secondary"
            label={t.shop.bookAndPickUp}
            a11yLabel={`${t.shop.bookAndPickUp}: ${o.salon.name}`}
            onPress={() => onBookWith({ slug: o.salon.slug, name: o.salon.name }, o.productId)}
          />
        </View>
      ) : null}
      {onOpenSalon && (
        <View style={{ marginTop: 8 }}>
          <Button
            kind={o.available ? 'link' : 'secondary'}
            label={t.shop.book}
            a11yLabel={`${t.shop.book}: ${o.salon.name}`}
            onPress={() => onOpenSalon({ slug: o.salon.slug, name: o.salon.name })}
          />
        </View>
      )}
    </Card>
  );
});

const styles = StyleSheet.create({
  group: { gap: 14 },
  screen: { padding: 20, paddingBottom: 128, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  small: { color: colors.muted, fontSize: 14 },
  price: { maxWidth: '100%', color: colors.ink, fontSize: 16, fontWeight: '600' },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  subheading: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  photo: { width: '100%', aspectRatio: 1, borderRadius: 14, backgroundColor: colors.soft },
  offerSalon: { flexBasis: 140, flexGrow: 1, minWidth: 0 },
  offerTop: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  done: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: 8 },
});
