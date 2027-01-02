import { useLargeText } from '../useLargeText';
import { useMarketPrice } from '../../clientMarket';
import { cosmeticWords } from '../../locales/cosmeticLabel';
import { checkoutCopy } from '@beauty/api-client/checkout';
import { sellerWords } from '../sellerWords';
import {
  adjacentWay,
  sellerWays,
  sortWays,
  startOf,
  usePickupStarts,
  type SellerOrder,
} from './sellerWays';
import { useUpcomingVisits, VisitPickup } from './VisitPickup';
import { Sizes, Gallery } from './Variants';
import { OldPrice } from './OldPrice';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { type ClientApi, type Locale, type ShopOffer, type ShopProduct } from '../../api';
import { clientLocation } from '../../clientLocation';
import { distanceText, formatMoment, salonAddress } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { cartText, deliveryFee, inBasket, nextVisitAt } from '../../shop';
import { Button, Chip, colors, Disclosure, Heading, Pressable, useProductSurface } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { marketWords } from '../marketWords';
import { readAddress } from './addressRead';
import { Heart, ProductPhoto, productType } from './ProductCard';
import { themedStyles } from '../../theme';

/** How far a salon is; its time zone says whether to count in miles. */
type Distance = { km: number; timeZone: string };

type MarketActions = {
  product: ShopProduct;
  signedIn?: boolean;
  initialOfferId: string;
  basket: ReadonlyMap<string, number>;
  saved: boolean;
  onSave: () => void;
  onAdd: (offer: ShopOffer) => void;
  onOpenSalon: (salon: ShopOffer['salon']) => void;
};

export function Address({
  api,
  offer,
  locale,
}: {
  api: ClientApi;
  offer: ShopOffer;
  locale: Locale;
}) {
  const { salon } = offer;
  const [address, setAddress] = useState('');
  useEffect(() => {
    setAddress('');
    if (salon.addressLine) return;
    return readAddress(api, locale, salon.slug, setAddress);
  }, [api, locale, salon.slug, salon.addressLine]);
  const line = address || salonAddress(salon);
  return line ? <Text style={styles.small}>{line}</Text> : null;
}

function CosmeticLabel({
  label,
  locale,
}: {
  label: NonNullable<ShopOffer['cosmeticLabel']>;
  locale: Locale;
}) {
  const words = cosmeticWords[locale];
  const fields = [
    'instructions',
    'inci',
    'warnings',
    'manufacturer',
    'responsiblePersonEU',
  ] as const;
  return (
    <View style={styles.details}>
      {fields.map((field) => (
        <Disclosure key={field} label={words[field]}>
          <Text selectable style={styles.description}>
            {label[field]}
          </Text>
        </Disclosure>
      ))}
    </View>
  );
}

export function MarketProduct(
  props: MarketActions & {
    api: ClientApi;
    t: Dictionary;
    locale: Locale;
    onBack: () => void;
    onDelivery: (offer: ShopOffer) => void;
  },
) {
  const large = useLargeText();
  const { api, t, locale, product: p } = props;
  const marketPrice = useMarketPrice();
  const surface = useProductSurface();
  const words = marketWords[locale];
  const sellers = sellerWords[locale];
  const [choice, choose] = useState(props.initialOfferId);
  // Which line of the sellers the buyer has touched: by courier or not.
  const [byCourier, setByCourier] = useState<boolean>();
  const [distances, setDistances] = useState(new Map<string, Distance>());
  const [order, setOrder] = useState<SellerOrder>('cheapest');
  const [locating, setLocating] = useState(false);
  const [distanceError, setDistanceError] = useState(false);
  const radios = useRef(new Map<string, ComponentRef<typeof View>>());
  const lastAdd = useRef<{ id: string; time: number } | null>(null);
  function add(offer: ShopOffer, courier = false) {
    const now = Date.now();
    if (lastAdd.current?.id === offer.productId && now - lastAdd.current.time < 350) return;
    lastAdd.current = { id: offer.productId, time: now };
    if (courier) props.onDelivery(offer);
    else props.onAdd(offer);
  }
  function sortBy(next: SellerOrder) {
    setOrder(next);
    setLocating(false);
    setDistanceError(false);
  }

  const productOffers = useMemo(
    () =>
      (Array.isArray(p.offers) ? p.offers : []).filter(
        (o) =>
          o?.productId &&
          o.salon?.slug &&
          o.salon.name &&
          o.currency &&
          typeof o.available === 'boolean' &&
          Number.isSafeInteger(o.priceGrosze) &&
          o.priceGrosze >= 0,
      ),
    [p.offers],
  );
  const visits = useUpcomingVisits(
    api,
    !!props.signedIn &&
      productOffers.some((o) => o.available && o.fulfillment?.includes('pickup_at_salon')),
  );
  const chosen =
    productOffers.find((o) => o.productId === choice || o.marketOfferId === choice) ??
    productOffers[0];
  const offers = useMemo(
    () => productOffers.filter((o) => o.variantLabel === chosen?.variantLabel),
    [productOffers, chosen?.variantLabel],
  );
  const multi = offers.length > 1;
  const cheapest = offers.find((o) => o.available);
  const ways = sellerWays(offers);
  const wanted = chosen?.available ? chosen : cheapest;
  // Until the buyer picks a line, a seller who only sends gives way to the best sum with delivery.
  const keep =
    !wanted ||
    byCourier !== undefined ||
    inBasket(props.basket, wanted) ||
    ways.some((way) => way.offer === wanted && !way.courier);
  const selected = keep ? wanted : sortWays(ways)[0]!.offer;
  const current = selected ?? offers[0];
  const photo = current?.variantPhotoId ?? p.photoIds?.[0] ?? p.photoId;
  const gallery = (p.photoIds?.length ?? 0) > 1;
  const inCart = selected && inBasket(props.basket, selected);
  const unitPrice = (offer: ShopOffer) => {
    const per100 = offer.cosmeticLabel?.per100;
    if (!per100) return null;
    return (
      <Text style={styles.small}>
        {marketPrice(per100.priceGrosze, offer.currency, locale)} / 100 {per100.unit}
      </Text>
    );
  };
  const price = (offer: ShopOffer) => marketPrice(offer.priceGrosze, offer.currency, locale);
  const distance = (o: ShopOffer) => distances.get(o.salon.slug)?.km ?? Infinity;
  const { starts, reading } = usePickupStarts(
    sortWays(ways.filter((way) => !way.courier && way.offer.available)).map(
      (way) => way.offer.salon.slug,
    ),
    locale,
    multi && order === 'fastest',
  );
  const sorted = sortWays(
    ways,
    order === 'nearest'
      ? (way) => distance(way.offer)
      : order === 'fastest'
        ? (way) => startOf(starts, way)
        : undefined,
  );
  const own = ways.filter((way) => way.offer === current);
  const way = own.find((w) => w.courier === !!byCourier) ?? own[0];
  // Without the list of sellers the courier keeps a button of its own.
  const courier = multi && !!way?.courier;
  const lowest = Math.min(...ways.filter((w) => w.offer.available).map((w) => w.total));
  const comparable = offers.every((o) => o.currency === current?.currency);
  const type = productType(t, locale, p);
  const [beforeSalon, afterSalon] = words.at.split('{salon}');
  // A size change can replace only some salons. Keep other reads bounded by
  // their timeout, but never let a previous size publish its results.
  const distanceReads = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const reads = distanceReads.current;
    return () => {
      for (const controller of reads.values()) controller.abort();
      reads.clear();
    };
  }, [api, locale, order, multi]);

  useEffect(() => {
    if (order !== 'nearest' || !multi) return;
    let live = true;
    const reads = distanceReads.current;
    async function locateOffers() {
      setLocating(true);
      setDistances(new Map());
      setDistanceError(false);
      const near = await clientLocation(true);
      if (!live) return;
      const found = new Map<string, Distance>();
      if (near) {
        const salons = new Map<string, Set<string>>();
        for (const { salon } of offers) {
          const slugs = salons.get(salon.name) ?? new Set<string>();
          slugs.add(salon.slug);
          salons.set(salon.name, slugs);
        }
        await Promise.allSettled(
          Array.from(salons, async ([name, slugs]) => {
            const controller = new AbortController();
            reads.get(name)?.abort();
            reads.set(name, controller);
            try {
              const list = await withNetworkTimeout(
                api.directory(
                  { q: name, near },
                  { locale, signal: controller.signal, refresh: true },
                ),
              );
              for (const { slug, distanceKm, timezone } of list.items) {
                if (slugs.has(slug) && distanceKm != null)
                  found.set(slug, { km: distanceKm, timeZone: timezone });
              }
            } finally {
              controller.abort();
              if (reads.get(name) === controller) reads.delete(name);
            }
          }),
        );
      }
      if (!live) return;
      setLocating(false);
      setDistances(found);
      if (!found.size) {
        setDistanceError(true);
        setOrder('cheapest');
      }
    }
    void locateOffers();
    return () => {
      live = false;
    };
  }, [api, locale, offers, order, multi]);

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={{ paddingBottom: 18 }}>
        <View
          style={[
            styles.hero,
            surface,
            gallery
              ? large
                ? { minHeight: 60 }
                : { height: 60 }
              : photo && { aspectRatio: multi ? 1.55 : 1.16 },
          ]}
        >
          {!gallery && <ProductPhoto id={photo} name={p.name} />}
          <View style={styles.back}>
            <Button label="‹" kind="link" a11yLabel={t.shop.backToShop} onPress={props.onBack} />
          </View>
        </View>
        <View style={styles.body}>
          {gallery && (
            <Gallery key={current?.productId} ids={p.photoIds!} initial={photo} name={p.name} />
          )}
          {!!type && <Text style={styles.type}>{type}</Text>}
          <Heading>{p.name}</Heading>
          <Sizes
            offers={productOffers}
            current={current}
            choose={(id) => {
              choose(id);
              setByCourier(undefined);
            }}
            soldOut={t.shop.soldOut}
          />
          {!multi && current && <OldPrice offer={current} locale={locale} />}
          {!multi && current && (
            <View style={styles.row}>
              <Text style={styles.price}>{price(current)}</Text>
              {unitPrice(current)}
            </View>
          )}
          {multi && (
            <>
              <View style={styles.row}>
                <Text role="heading" aria-level={2} style={styles.subtitle}>
                  {words.where} · {fill(t.shop.salons, { n: String(offers.length) })}
                </Text>
                <View style={styles.row}>
                  {comparable && (
                    <Chip
                      compact
                      label={words.cheapest}
                      pressed={order === 'cheapest'}
                      onPress={() => sortBy('cheapest')}
                    />
                  )}
                  <Chip
                    compact
                    label={sellers.fastest}
                    pressed={order === 'fastest'}
                    onPress={() => sortBy('fastest')}
                  />
                  <Chip
                    compact
                    label={locating ? t.catalog.locating : words.nearest}
                    disabled={locating}
                    pressed={order === 'nearest'}
                    onPress={() => setOrder('nearest')}
                  />
                </View>
              </View>
              {distanceError && (
                <Text role="status" style={styles.small}>
                  {words.noDistance}
                </Text>
              )}
              {order === 'fastest' && starts?.size === 0 && (
                <Text role="status" style={styles.small}>
                  {sellers.noTimes}
                </Text>
              )}
              <View
                role="radiogroup"
                aria-busy={reading}
                aria-label={words.where}
                style={{ gap: 12 }}
              >
                {sorted.map((row) => {
                  const o = row.offer;
                  const active = selected?.productId === o.productId && way?.key === row.key;
                  const away = row.courier ? undefined : distances.get(o.salon.slug);
                  const start = row.courier ? undefined : starts?.get(o.salon.slug);
                  const visit = row.courier ? undefined : nextVisitAt(visits, o.salon.slug);
                  const ships = ways.some((w) => w.courier);
                  const pick = (next: typeof row) => {
                    choose(next.offer.productId);
                    setByCourier(next.courier);
                  };
                  return (
                    <Pressable
                      key={row.key}
                      accessibilityRole="radio"
                      ref={(node) => {
                        if (node) radios.current.set(row.key, node);
                        else radios.current.delete(row.key);
                      }}
                      tabIndex={Platform.OS === 'web' ? (active ? 0 : -1) : undefined}
                      onKeyDown={(event) => {
                        if (Platform.OS !== 'web' || !o.available) return;
                        const key = event.nativeEvent.key;
                        const forward = key === 'ArrowRight' || key === 'ArrowDown';
                        if (!forward && key !== 'ArrowLeft' && key !== 'ArrowUp') return;
                        event.preventDefault();
                        const next = adjacentWay(sorted, row.key, forward ? 1 : -1);
                        if (next) {
                          pick(next);
                          radios.current.get(next.key)?.focus();
                        }
                      }}
                      accessibilityState={{ checked: active, disabled: !o.available }}
                      aria-checked={active}
                      disabled={!o.available}
                      onPress={() => pick(row)}
                      style={[
                        styles.offer,
                        large && { flexDirection: 'column', alignItems: 'stretch' },
                        active && styles.selected,
                      ]}
                    >
                      <View
                        style={[
                          styles.radio,
                          active && styles.checked,
                          !o.available && { opacity: 0.55 },
                        ]}
                      />
                      <View style={[{ gap: 4 }, !large && { flex: 1 }]}>
                        <Text style={styles.name}>{o.salon.name}</Text>
                        {comparable && o.available && row.total === lowest && (
                          <Text style={styles.deal}>
                            {words.cheapest.toLocaleLowerCase(locale)}
                          </Text>
                        )}
                        {!!o.checkoutSeller?.legalName && (
                          <Text style={styles.small}>
                            {checkoutCopy[locale].seller} · {o.checkoutSeller.legalName}
                          </Text>
                        )}
                        {row.courier ? (
                          <Text style={styles.small}>
                            {fill(sellers.withCourier, {
                              price: price(o),
                              fee: marketPrice(row.fee, o.currency, locale),
                            })}
                          </Text>
                        ) : (
                          <>
                            {(ships || visit || start) && (
                              <Text style={styles.small}>
                                {visit
                                  ? fill(sellers.visit, {
                                      when: formatMoment(visit.start, visit.timezone, locale),
                                    })
                                  : start
                                    ? fill(sellers.from, {
                                        when: start.label,
                                      })
                                    : sellers.pickup}
                              </Text>
                            )}
                            <Address api={api} offer={o} locale={locale} />
                          </>
                        )}
                        {row.courier && order === 'fastest' && (
                          <Text style={styles.small}>{o.shippingNote || sellers.courierTime}</Text>
                        )}
                        {away != null && (
                          <Text style={styles.small}>
                            {distanceText(t.catalog.distance, away.km, locale, away.timeZone)}
                          </Text>
                        )}
                      </View>
                      <View style={!large && { alignItems: 'flex-end', maxWidth: '40%' }}>
                        <OldPrice offer={o} locale={locale} />
                        <Text style={styles.name}>
                          {marketPrice(row.total, o.currency, locale)}
                        </Text>
                        {unitPrice(o)}
                        <Text style={{ color: o.available ? colors.inStock : colors.danger }}>
                          {o.available ? words.stock : words.sold}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.small}>
                {order === 'nearest'
                  ? sellers.byDistance
                  : order === 'fastest'
                    ? sellers.byTime
                    : sellers.bySum}
              </Text>
            </>
          )}
          {current && (
            <View style={styles.details}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={current.salon.name}
                onPress={() => props.onOpenSalon(current.salon)}
                style={{ justifyContent: 'center', gap: 4 }}
              >
                <Text style={{ color: colors.plain, fontSize: 16 }}>
                  {beforeSalon}
                  <Text style={styles.name}>{current.salon.name}</Text>
                  {afterSalon} ›
                </Text>
                {!multi && (
                  <>
                    {!!current.checkoutSeller?.legalName && (
                      <Text style={styles.small}>
                        {checkoutCopy[locale].seller} · {current.checkoutSeller.legalName}
                      </Text>
                    )}
                    <Address key={current.productId} api={api} offer={current} locale={locale} />
                  </>
                )}
              </Pressable>
              {props.signedIn && selected?.fulfillment?.includes('pickup_at_salon') && (
                <VisitPickup
                  key={api.sessionId}
                  api={api}
                  visits={visits}
                  t={t}
                  locale={locale}
                  offer={selected}
                  name={p.name}
                />
              )}
              {selected && !selected.fulfillment?.includes('shipping') && (
                <Text style={styles.small}>{t.shop.pickup}</Text>
              )}
              {!multi && selected && selected.fulfillment?.includes('shipping') && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => props.onDelivery(selected)}
                  style={styles.shipping}
                >
                  <Text style={styles.name}>{words.courier}</Text>
                  {selected.shippingPriceGrosze != null && (
                    <Text style={{ color: colors.plain }}>
                      {marketPrice(deliveryFee(selected), selected.currency, locale)} ›
                    </Text>
                  )}
                </Pressable>
              )}
            </View>
          )}
          {!selected && (
            <Text role="status" style={styles.small}>
              {t.shop.soldOut}
            </Text>
          )}
          {selected && !courier && (
            <Button
              kind="secondary"
              label={cartText[locale].pickup}
              onPress={() => add(selected)}
            />
          )}
          {current?.cosmeticLabel && (
            <CosmeticLabel key={current.productId} label={current.cosmeticLabel} locale={locale} />
          )}
          {!!p.description && <Text style={styles.description}>{p.description}</Text>}
        </View>
      </ScrollView>
      <View style={[styles.footer, large && { flexWrap: 'wrap' }]}>
        {selected && (
          <View style={large ? { width: '100%' } : { flex: 1 }}>
            <Button
              label={
                (inCart ? words.added : words.add) +
                ' · ' +
                (courier ? marketPrice(way.total, selected.currency, locale) : price(selected))
              }
              onPress={() => add(selected, courier)}
            />
          </View>
        )}
        <View style={styles.heart}>
          <Heart
            active={props.saved}
            label={(props.saved ? words.unsave : words.save) + ': ' + p.name}
            onPress={props.onSave}
          />
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  page: { flex: 1, backgroundColor: colors.card },
  hero: {
    width: '100%',
    padding: 12,
    alignItems: 'flex-start',
  },
  back: { backgroundColor: colors.card, borderRadius: 24 },
  body: { padding: 16, gap: 12 },
  type: { fontSize: 12, letterSpacing: 0.5, color: colors.muted },
  price: { color: colors.plain, fontSize: 24, fontWeight: '800' },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    maxWidth: '100%',
  },
  subtitle: { color: colors.plain, fontSize: 18, fontWeight: '700', flexShrink: 1 },
  offer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderWidth: 1,
    borderRadius: 14,
    borderColor: colors.line,
  },
  selected: { borderWidth: 2, padding: 11, borderColor: colors.ink },
  radio: { width: 18, height: 18, borderWidth: 1, borderRadius: 10, borderColor: colors.muted },
  checked: { borderWidth: 6, borderColor: colors.accent },
  name: { color: colors.plain, maxWidth: '100%', fontWeight: '700', fontSize: 16 },
  small: { fontSize: 13, color: colors.muted },
  deal: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: colors.dealSurface,
    color: colors.ink,
    fontSize: 12,
    fontWeight: '600',
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  details: {
    borderColor: colors.line,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    paddingVertical: 8,
    gap: 8,
  },
  shipping: {
    borderTopWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
  },
  description: { fontSize: 16, lineHeight: 23, color: colors.ink },
  footer: {
    padding: 12,
    borderTopWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  heart: { borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
}));
