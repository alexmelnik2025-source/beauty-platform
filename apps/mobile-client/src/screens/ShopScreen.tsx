import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  ClientApi,
  ClientAppointment,
  ClientAppointmentList,
  Locale,
  ShopCategory,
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
  deliveryFee,
  clientMarket,
  marketText,
  markOfferSoldOut,
  recentReads,
  fromCurrency,
  nextVisitAt,
  marketCategories,
  filterMarketProducts,
  emptyMarketSelection,
  basketTotals,
  marketPrice,
  cartText,
} from '../shop';
import { ProductActionButton, reserveOne, useProductLock } from './VisitProductsCard';
import { Button, Card, Chip, colors, ErrorText, Heading, Pressable } from '../ui';

import { pickupGroups } from './pickupOrder';
import { CartPickup, PickupButton } from './CartPickup';
import { MarketFilters } from './MarketFilters';
import { marketWords, marketSummary } from './marketWords';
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
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ShopCategory | null>(null);
  const [items, setItems] = useState<ShopProduct[]>([]);
  const [filters, setFilters] = useState(emptyMarketSelection);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [basket, setBasket] = useState<string[]>([]);
  const [showBasket, setShowBasket] = useState(false);
  const [checkout, setCheckout] = useState<ShopProduct[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? items.find((product) => product.id === openId) : null;
  const markSoldOut = useCallback((productId: string, offerId: string) => {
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
        setBasket((ids) => ids.filter((id) => rows.some((row) => row.id === id)));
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
  const search = query.trim().toLocaleLowerCase(locale);
  const brands = useMemo(
    () =>
      [...new Set(items.flatMap((item) => (item.brand ? [item.brand] : [])))].sort((a, b) =>
        a.localeCompare(b, locale),
      ),
    [items, locale],
  );
  const salons = useMemo(
    () =>
      new Map(
        items.flatMap((item) => item.offers.map(({ salon }) => [salon.slug, salon.name] as const)),
      ),
    [items],
  );
  const visible = showBasket
    ? items.filter((item) => basket.includes(item.id))
    : filterMarketProducts(items, filters, category, search, locale);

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
  if (open) {
    return (
      <ProductView
        product={open}
        onPickup={(offer) => {
          setBasket((ids) => (ids.includes(open.id) ? ids : [...ids, open.id]));
          setCheckout([{ ...open, offers: [offer] }]);
        }}
        visitReads={visits}
        api={api}
        signedIn={props.signedIn}
        t={t}
        locale={locale}
        onBack={() => setOpenId(null)}
        onOrdered={() => {
          setOpenId(null);
          setBasket((ids) => ids.filter((id) => id !== open.id));
          setAttempt((n) => n + 1);
        }}
        onReserved={() => setBasket((ids) => ids.filter((id) => id !== open.id))}
        onSoldOut={markSoldOut}
        onOpenSalon={props.onOpenSalon}
        onBookWith={props.onBookWith}
      />
    );
  }

  const filtered = Boolean(search || category || filters.brand || filters.salon);
  const empty = !busy && !failure && visible.length === 0;
  function clearFilters() {
    setFilters(emptyMarketSelection);
    setQuery('');
    setCategory(null);
  }

  return (
    <FlatList
      data={visible}
      numColumns={2}
      columnWrapperStyle={styles.columns}
      renderItem={({ item }) => (
        <ProductRow
          product={item}
          locale={locale}
          t={t}
          selected={basket.includes(item.id)}
          onToggle={toggleProduct}
          onOpen={setOpenId}
        />
      )}
      keyExtractor={productKey}
      windowSize={5}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.group}>
          <View style={styles.top}>
            <Button
              kind="link"
              label={showBasket ? t.shop.backToShop : t.salon.back}
              onPress={showBasket ? () => setShowBasket(false) : props.onBack}
            />
          </View>
          <View style={styles.header}>
            <Heading>{showBasket ? labels.cart : labels.title}</Heading>
            {!showBasket && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${labels.cart}, ${basket.length}`}
                onPress={() => setShowBasket(true)}
                style={styles.cartButton}
              >
                <Text accessible={false} style={{ fontSize: 22 }}>
                  🛒
                </Text>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{basket.length}</Text>
                </View>
              </Pressable>
            )}
          </View>
          {!showBasket && (
            <>
              <TextInput
                accessibilityLabel={t.shop.search}
                placeholder={t.shop.search}
                placeholderTextColor={colors.placeholder}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                inputMode="search"
                style={styles.input}
              />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chips}
                accessibilityLabel={t.shop.categoriesLabel}
              >
                <Chip
                  label={t.shop.all}
                  pressed={category === null}
                  onPress={() => setCategory(null)}
                />
                {marketCategories(items).map((c) => (
                  <Chip
                    key={c}
                    label={t.shop.categories[c]}
                    pressed={category === c}
                    onPress={() => setCategory(category === c ? null : c)}
                  />
                ))}
              </ScrollView>
              {items.length > 0 && (
                <MarketFilters
                  locale={locale}
                  all={t.shop.all}
                  brands={brands}
                  salons={salons}
                  selection={filters}
                  onChange={setFilters}
                />
              )}
              {!busy && !failure && (
                <Text style={styles.small}>{marketSummary(locale, visible.length)}</Text>
              )}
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
                {showBasket ? labels.empty : filtered ? t.shop.noMatch : t.shop.empty}
              </Text>
              {!showBasket && filtered && (
                <Button kind="secondary" label={t.catalog.clearLanguages} onPress={clearFilters} />
              )}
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

const ProductRow = memo(function ProductRow({
  product: p,
  locale,
  t,
  onOpen,
  selected,
  onToggle,
}: {
  selected: boolean;
  onToggle: (id: string) => void;
  product: ShopProduct;
  locale: Locale;
  t: Dictionary;
  onOpen: (productId: string) => void;
}) {
  const offer = p.offers[0];
  const labels = marketText[locale];
  const offers = p.offers.some((o) => o.available) ? p.offers.filter((o) => o.available) : p.offers;
  const price = marketPrice(p.fromPriceGrosze, fromCurrency(p), locale);
  const from =
    new Set(offers.map((o) => `${o.priceGrosze}-${o.currency}`)).size > 1
      ? fill(t.shop.from, { price })
      : offers.length
        ? price
        : null;
  const pickup = offer?.available
    ? fill(marketWords[locale].at, { salon: offer.salon.name })
    : t.shop.soldOut;
  return (
    <View style={styles.tile}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[p.name, p.brand, from, pickup].filter(Boolean).join(', ')}
        onPress={() => onOpen(p.id)}
        style={({ pressed }) => [styles.tileContent, pressed && { opacity: 0.7 }]}
      >
        {p.photoId ? (
          <Image
            resizeMethod="resize"
            source={{ uri: photoUri(p.photoId) }}
            accessibilityLabel={p.name}
            style={styles.productPhoto}
          />
        ) : (
          <View style={[styles.productPhoto, styles.noPhoto]} />
        )}
        {p.brand && <Text style={styles.brand}>{p.brand.toLocaleUpperCase(locale)}</Text>}
        <Text style={styles.name}>{p.name}</Text>
        {from && <Text style={styles.price}>{from}</Text>}
        <Text style={offer?.available ? styles.pickup : styles.small}>
          {offer?.available ? '✓ ' : ''}
          {pickup}
        </Text>
      </Pressable>
      {(selected || offer?.available) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${selected ? labels.remove : labels.add}: ${p.name}, ${offer?.salon.name}`}
          onPress={() => onToggle(p.id)}
          style={styles.add}
        >
          <Text style={styles.addText}>{selected ? '−' : '+'}</Text>
        </Pressable>
      )}
    </View>
  );
});

/**
 * One product: its picture and description, and the salons where the client picks it up.
 * Signed in with a visit ahead at a salon, its offer leads with "Odbiorę przy wizycie · <date>":
 * one tap puts one piece aside for that visit (paid at the salon, taken back in "Moje wizyty").
 * Without a visit there, "Zapisz się i odbierz" opens the salon's booking and the product is put
 * aside right after the visit is booked.
 */
export function ProductView(props: {
  onPickup?: (offer: ShopOffer) => void;
  onOrdered: () => void;
  onReserved?: () => void;
  onSoldOut: (productId: string, offerId: string) => void;
  visitReads: ReturnType<typeof recentReads<ClientAppointmentList>>;
  product: Pick<ShopProduct, 'id' | 'name' | 'offers' | 'description' | 'photoId' | 'brand'>;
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
        productName={p.name}
        onBack={() => setDelivery(null)}
        onDone={props.onOrdered}
        doneLabel={props.backLabel}
      />
    );
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.top}>
        <Button kind="link" label={props.backLabel ?? t.shop.backToShop} onPress={props.onBack} />
      </View>
      {p.photoId ? (
        <Image
          source={{ uri: photoUri(p.photoId) }}
          style={styles.photo}
          accessible
          accessibilityLabel={p.name}
        />
      ) : null}
      <Heading>{p.name}</Heading>
      {p.brand ? <Text style={styles.text}>{p.brand}</Text> : null}
      {p.description ? <Text style={styles.body}>{p.description}</Text> : null}
      <Text role="heading" aria-level={2} style={styles.subheading}>
        {!props.onPickup && p.offers.some((o) => o.fulfillment?.includes('shipping'))
          ? t.shipping.method
          : t.shop.where}
      </Text>
      {(props.onPickup || !p.offers.some((o) => o.fulfillment?.includes('shipping'))) && (
        <Text style={styles.small}>{t.shop.pickup}</Text>
      )}
      {needsVisits && visits === null && !visitsError ? (
        <ActivityIndicator accessibilityLabel={t.visits.upcoming} color={colors.ink} />
      ) : null}
      {needsVisits && visitsError ? (
        <View>
          <ErrorText>{visitsError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
      {p.offers.length === 0 && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {p.offers.map((o) => (
        <OfferRow
          key={o.productId}
          onPickup={props.onPickup}
          onDelivery={setDelivery}
          offer={o}
          productId={p.id}
          onReserved={props.onReserved}
          onSoldOut={props.onSoldOut}
          productName={p.name}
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
  onPickup,
  onReserved,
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
  onReserved?: () => void;
  onPickup?: (offer: ShopOffer) => void;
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
  const reserveLabel = fill(onPickup ? marketWords[locale].reserve : t.shop.reserve, { when });
  return (
    <Card>
      <View style={styles.offerTop}>
        {onPickup && onOpenSalon ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={o.salon.name}
            style={[styles.offerSalon, { minHeight: 44, justifyContent: 'center' }]}
            onPress={() => onOpenSalon(o.salon)}
          >
            <Text style={[styles.name, { textDecorationLine: 'underline' }]}>{o.salon.name}</Text>
          </Pressable>
        ) : (
          <Text style={[styles.name, styles.offerSalon]}>{o.salon.name}</Text>
        )}
        <Text style={styles.price}>{marketPrice(o.priceGrosze, o.currency, locale)}</Text>
      </View>
      <Text style={styles.small}>
        {[o.salon.addressLine, o.salon.city].filter(Boolean).join(', ') || address}
      </Text>
      {!o.available && !reservedFor && (
        <Text role="status" style={styles.small}>
          {t.shop.soldOut}
        </Text>
      )}
      {!onPickup && o.available && o.fulfillment?.includes('shipping') && (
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
      {onPickup && o.available && !reservedFor && (
        <PickupButton
          label={cartText[locale].pickup}
          disabled={lock.busy}
          onPress={() => onPickup(o)}
        />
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
            kind={onPickup ? 'secondary' : undefined}
            label={reserveLabel}
            a11yLabel={`${reserveLabel}, ${productName}: ${o.salon.name}`}
            action={async (retry) => {
              try {
                const result = await reserve(retry);
                if (result.available.some((item) => item.id === o.productId && !item.available)) {
                  onSoldOut(productId, o.productId);
                }
                setReservedFor(when);
                onReserved?.();
              } catch (error) {
                if (!(error instanceof ApiError && error.code === 'OUT_OF_STOCK')) throw error;
                onSoldOut(productId, o.productId);
              }
            }}
          />
        </View>
      ) : !onPickup && o.available && visitsKnown ? (
        <View style={{ marginTop: 8 }}>
          <Button
            kind="secondary"
            label={t.shop.bookAndPickUp}
            a11yLabel={`${t.shop.bookAndPickUp}: ${o.salon.name}`}
            onPress={() => onBookWith({ slug: o.salon.slug, name: o.salon.name }, o.productId)}
          />
        </View>
      ) : null}
      {!onPickup && onOpenSalon && (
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
  tile: {
    width: '48%',
    borderRadius: 16,
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    padding: 8,
    gap: 6,
  },
  tileContent: { gap: 5, flexGrow: 1 },
  productPhoto: { width: '100%', aspectRatio: 1, borderRadius: 10 },
  add: {
    alignSelf: 'flex-end',
    backgroundColor: colors.ink,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addText: { color: colors.card, fontSize: 24 },
  cartButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    right: -3,
    top: -3,
    borderRadius: 12,
    paddingHorizontal: 5,
    minWidth: 20,
    backgroundColor: colors.ink,
  },
  badgeText: { color: colors.card, textAlign: 'center', fontSize: 12, fontWeight: '700' },
  brand: { fontSize: 12, letterSpacing: 1, color: colors.muted, fontWeight: '600' },
  pickup: { fontSize: 14, color: '#21633e' },
  group: { gap: 14 },
  screen: { padding: 20, paddingBottom: 128, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  text: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 23 },
  small: { color: colors.muted, fontSize: 14 },
  price: { maxWidth: '100%', color: colors.ink, fontSize: 16, fontWeight: '600' },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  subheading: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  chips: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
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
