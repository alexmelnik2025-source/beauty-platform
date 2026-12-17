import { Sizes, Gallery } from './market/Variants';
import { OldPrice } from './market/OldPrice';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
  marketText,
  markOfferSoldOut,
  recentReads,
  nextVisitAt,
  basketTotals,
  marketPrice,
  cartText,
} from '../shop';
import { ProductActionButton, reserveOne, useProductLock } from './VisitProductsCard';
import { Button, Card, Chip, colors, ErrorText, Heading } from '../ui';

import { pickupGroups } from './pickupOrder';
import { CartPickup, PickupButton } from './CartPickup';
import { MarketCatalog, initialCatalog } from './market/MarketCatalog';
import { MarketProduct, type MarketActions } from './market/MarketProduct';
import { ProductCard } from './market/ProductCard';
import { cardId, groupProducts, type StockItem } from './market/catalog';
import { useSavedProducts } from './market/useSavedProducts';
import { ShippingCheckout } from './ShippingCheckout';

const photoUri = (id: string) => `${API_URL}/v1/public/photos/${encodeURIComponent(id)}`;

export function ShopScreen(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onBack: () => void;
  /** Signed in: an offer at a salon where I have a visit ahead offers "Odbiorę przy wizycie". */
  signedIn: boolean;
  /** "Umów wizytę" at an offer: the salon's page with its booking. */
  onOpenSalon: (salon: { slug: string; name: string }) => void;
  /** "Zapisz się i odbierz": the salon's booking; the product is put aside once it is booked. */
  onBookWith: (salon: { slug: string; name: string }, productId: string) => void;
}) {
  const { api, t, locale } = props;
  const labels = marketText[locale];
  const [catalog, setCatalog] = useState(initialCatalog);
  const saved = useSavedProducts();
  const [items, setItems] = useState<StockItem[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [basket, setBasket] = useState<string[]>([]);
  const [showBasket, setShowBasket] = useState(false);
  const [checkout, setCheckout] = useState<ShopProduct[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? items.find((product) => product.id === openId) : null;
  const detail =
    open && !showBasket
      ? groupProducts(items.filter((row) => cardId(row) === cardId(open)))[0]
      : open;
  const markSoldOut = useCallback((productId: string, offerId: string) => {
    setBasket((ids) => ids.filter((id) => id !== offerId));
    setItems((rows) =>
      rows.map((row) => (row.id === productId ? markOfferSoldOut(row, offerId) : row)),
    );
  }, []);
  const visits = useMemo(() => recentReads<ClientAppointmentList>(), [api, props.signedIn]);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailure(null);
    setItems([]);
    withNetworkTimeout(
      recentSalonsStore
        .get()
        .then((recent) => clientMarket(api, recent, props.signedIn, controller.signal, setItems)),
    )
      .then((rows) => {
        if (controller.signal.aborted) return;
        setItems(rows);
        setBasket((ids) =>
          ids.filter((id) => rows.some((row) => row.id === id && row.offers[0]?.available)),
        );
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

  const toggleProduct = (id: string) =>
    setBasket((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
  const visible = items.filter((item) => basket.includes(item.id));

  const groups = showBasket ? pickupGroups(visible) : null;

  if (checkout) {
    return (
      <CartPickup
        api={api}
        signedIn={props.signedIn}
        items={checkout}
        t={t}
        locale={locale}
        onReserved={(id) => setBasket((ids) => ids.filter((other) => other !== id))}
        onSoldOut={markSoldOut}
        onBookWith={
          open && !showBasket
            ? (salon, id) => {
                setCheckout(null);
                props.onBookWith(salon, id);
              }
            : undefined
        }
        onBack={() => {
          setCheckout(null);
          setOpenId(null);
          setShowBasket(true);
        }}
      />
    );
  }
  if (open && detail) {
    const remember = (offer: ShopOffer) =>
      setBasket((ids) => (ids.includes(offer.productId) ? ids : [...ids, offer.productId]));
    const remove = (offer: ShopOffer) =>
      setBasket((ids) => ids.filter((id) => id !== offer.productId));
    return (
      <ProductView
        product={detail}
        market={{
          product: detail,
          initialOfferId: open.id,
          basket,
          saved: saved.ids.includes(cardId(open)),
          onSave: () => saved.toggle(cardId(open)),
          onAdd: (offer) => {
            remember(offer);
            setOpenId(null);
            setShowBasket(true);
          },
          onPickup: (offer) => {
            remember(offer);
            setCheckout(items.filter((item) => item.id === offer.productId));
          },
          onOpenSalon: props.onOpenSalon,
          onReserved: remove,
          onSoldOut: (offer) => markSoldOut(offer.productId, offer.productId),
        }}
        visitReads={visits}
        api={api}
        signedIn={props.signedIn}
        t={t}
        locale={locale}
        onBack={() => setOpenId(null)}
        onOrdered={(offer) => {
          setOpenId(null);
          remove(offer);
          setAttempt((n) => n + 1);
        }}
        onSoldOut={markSoldOut}
        onBookWith={props.onBookWith}
      />
    );
  }
  if (!showBasket)
    return (
      <MarketCatalog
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
        onToggle={toggleProduct}
        onCart={() => setShowBasket(true)}
        onBack={props.onBack}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  const empty = !busy && !failure && visible.length === 0;
  return (
    <FlatList
      data={visible}
      numColumns={2}
      columnWrapperStyle={styles.columns}
      renderItem={({ item }) => (
        <View style={{ width: '48%' }}>
          <ProductCard
            product={item}
            t={t}
            locale={locale}
            basket={basket}
            onToggle={toggleProduct}
            onOpen={() => setOpenId(item.id)}
            saved={saved.ids.includes(cardId(item))}
            onSave={() => saved.toggle(cardId(item))}
          />
          {item.offers[0]?.variantLabel && (
            <Sizes
              current={item.offers[0]}
              soldOut={t.shop.soldOut}
              offers={items
                .filter(
                  (row) =>
                    cardId(row) === cardId(item) &&
                    row.offers[0]?.salon.slug === item.offers[0]?.salon.slug &&
                    (!basket.includes(row.id) || row.id === item.id),
                )
                .flatMap((row) => row.offers)}
              choose={(id) => setBasket((ids) => ids.map((old) => (old === item.id ? id : old)))}
            />
          )}
        </View>
      )}
      keyExtractor={productKey}
      windowSize={5}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.group}>
          {showBasket && (
            <>
              <View style={styles.top}>
                <Button
                  kind="link"
                  label={t.shop.backToShop}
                  onPress={() => setShowBasket(false)}
                />
              </View>
              <View style={styles.header}>
                <Heading>{labels.cart}</Heading>
              </View>
            </>
          )}
          {groups &&
            Array.from(groups, ([slug, group]) => {
              const salon = group[0]!.offers[0]!.salon;
              const available = group.filter((item) => item.offers[0]!.available);
              return (
                <Card key={slug}>
                  <Text style={styles.name}>{salon.name}</Text>
                  {groups.size > 1 &&
                    group.map((item) => (
                      <Text key={item.id} style={styles.text}>
                        {item.name} ·{' '}
                        {item.offers[0]!.available
                          ? marketPrice(
                              item.offers[0]!.priceGrosze,
                              item.offers[0]!.currency,
                              locale,
                            )
                          : t.shop.soldOut}
                      </Text>
                    ))}
                  <Text style={styles.text}>
                    {cartText[locale].count}: {group.length}
                  </Text>
                  {!!available.length && (
                    <>
                      <Text style={styles.name}>
                        {fill(t.visitProducts.total, {
                          amount: Array.from(basketTotals(available), ([currency, sum]) =>
                            marketPrice(sum, currency, locale),
                          ).join(' + '),
                        })}
                      </Text>
                      <PickupButton
                        label={
                          groups.size === 1
                            ? cartText[locale].pickup
                            : cartText[locale].pickup + ' · ' + salon.name
                        }
                        disabled={busy}
                        onPress={() => setCheckout(available)}
                      />
                    </>
                  )}
                </Card>
              );
            })}
          {failure && !busy ? (
            <View>
              <ErrorText>{errorText(failure, t)}</ErrorText>
              <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
            </View>
          ) : null}
          {empty ? (
            <View style={styles.empty}>
              <Text role="status" style={styles.text}>
                {labels.empty}
              </Text>
            </View>
          ) : null}
        </View>
      }
      ListFooterComponent={
        <View style={styles.group}>
          {busy && items.length === 0 ? (
            <View
              accessible
              role="progressbar"
              accessibilityLabel={t.shop.title}
              aria-busy
              style={styles.row}
            >
              <View style={[styles.thumb, styles.noPhoto]} />
              <View style={{ flex: 1, gap: 8 }}>
                <View style={styles.skeletonLine} />
                <View style={[styles.skeletonLine, { width: '65%' }]} />
              </View>
            </View>
          ) : busy ? (
            <ActivityIndicator accessibilityLabel={t.shop.title} color={colors.ink} />
          ) : null}
        </View>
      }
    />
  );
}

const productKey = (product: ShopProduct) => product.id;

/**
 * One product: its picture and description, and the salons where the client picks it up.
 * Signed in with a visit ahead at a salon, its offer leads with "Odbiorę przy wizycie · <date>":
 * one tap puts one piece aside for that visit (paid at the salon, taken back in "Moje wizyty").
 * Without a visit there, "Zapisz się i odbierz" opens the salon's booking and the product is put
 * aside right after the visit is booked.
 */
export function ProductView(props: {
  market?: MarketActions;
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
      {' '}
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
  if (props.market)
    return (
      <MarketProduct
        {...props.market}
        t={t}
        locale={locale}
        api={api}
        visits={visits}
        visitStatus={visitStatus}
        onBack={props.onBack}
        onDelivery={setDelivery}
      />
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  columns: { justifyContent: 'space-between' },
  group: { gap: 14 },
  screen: { padding: 20, paddingBottom: 128, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  small: { color: colors.muted, fontSize: 14 },
  price: { maxWidth: '100%', color: colors.ink, fontSize: 16, fontWeight: '600' },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  subheading: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  row: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 12,
  },
  thumb: { width: 72, height: 72, borderRadius: 10 },
  noPhoto: { backgroundColor: colors.soft },
  photo: { width: '100%', aspectRatio: 1, borderRadius: 14, backgroundColor: colors.soft },
  empty: { gap: 8 },
  skeletonLine: { height: 12, borderRadius: 6, backgroundColor: colors.soft },
  offerSalon: { flexBasis: 140, flexGrow: 1, minWidth: 0 },
  offerTop: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  done: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: 8 },
});
