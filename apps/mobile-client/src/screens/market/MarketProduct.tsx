import { Sizes, Gallery } from './Variants';
import { OldPrice } from './OldPrice';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientAppointment,
  type Locale,
  type ShopOffer,
  type ShopProduct,
} from '../../api';
import { clientLocation } from '../../clientLocation';
import { formatKm, formatMoment } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { cartText, deliveryFee, marketPrice, nextVisitAt } from '../../shop';
import { Button, Chip, colors, Heading, Pressable, useProductSurface } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { ProductActionButton, reserveOne, useProductLock } from '../VisitProductsCard';
import { marketWords } from '../marketWords';
import { adjacentOffer } from './catalog';
import { Heart, ProductPhoto, productType } from './ProductCard';

export type MarketActions = {
  product: ShopProduct;
  initialOfferId: string;
  basket: string[];
  saved: boolean;
  onSave: () => void;
  onAdd: (offer: ShopOffer) => void;
  onPickup: (offer: ShopOffer) => void;
  onOpenSalon: (salon: ShopOffer['salon']) => void;
  onReserved: (offer: ShopOffer) => void;
  onSoldOut: (offer: ShopOffer) => void;
};

function Address({ api, offer, locale }: { api: ClientApi; offer: ShopOffer; locale: Locale }) {
  const { salon } = offer;
  const [address, setAddress] = useState('');
  useEffect(() => {
    if (salon.addressLine || salon.city) return;
    const controller = new AbortController();
    api.salon(salon.slug, { locale, signal: controller.signal }).then(
      (s) => {
        if (!controller.signal.aborted)
          setAddress([s.addressLine, s.city].filter(Boolean).join(', '));
      },
      () => {},
    );
    return () => controller.abort();
  }, [api, locale, salon]);
  const line = [salon.addressLine, salon.city].filter(Boolean).join(', ') || address;
  return line ? <Text style={styles.small}>{line}</Text> : null;
}

export function MarketProduct(
  props: MarketActions & {
    api: ClientApi;
    t: Dictionary;
    locale: Locale;
    visits: ClientAppointment[] | null;
    visitStatus: ReactNode;
    onBack: () => void;
    onDelivery: (offer: ShopOffer) => void;
  },
) {
  const { api, t, locale, product: p } = props;
  const surface = useProductSurface();
  const words = marketWords[locale];
  const [choice, choose] = useState(props.initialOfferId);
  const [distances, setDistances] = useState(new Map<string, number>());
  const [order, setOrder] = useState<'nearest' | 'cheapest'>('cheapest');
  const [locating, setLocating] = useState(false);
  const [distanceError, setDistanceError] = useState(false);
  const [reservations, setReservations] = useState(new Map<string, string>());
  const lock = useProductLock();
  const radios = useRef(new Map<string, ComponentRef<typeof View>>());
  const chosen = p.offers.find((o) => o.productId === choice) ?? p.offers[0];
  const offers = p.offers.filter((o) => o.variantLabel === chosen?.variantLabel);
  const multi = offers.length > 1;
  const cheapest = offers.find((o) => o.available);
  const selected = chosen?.available ? chosen : cheapest;
  const current = selected ?? offers[0];
  const photo = current?.variantPhotoId ?? p.photoIds?.[0] ?? p.photoId;
  const gallery = (p.photoIds?.length ?? 0) > 1;
  const reserved = current && reservations.get(current.productId);
  const inCart = selected && props.basket.includes(selected.productId);
  const price = (offer: ShopOffer) => marketPrice(offer.priceGrosze, offer.currency, locale);
  const distance = (o: ShopOffer) => distances.get(o.salon.slug) ?? Infinity;
  const sorted =
    order === 'nearest'
      ? [...offers].sort(
          (a, b) => Number(b.available) - Number(a.available) || distance(a) - distance(b),
        )
      : offers;
  const comparable = offers.every((o) => o.currency === current?.currency);
  const type = productType(t, locale, p);
  const [beforeSalon, afterSalon] = words.at.split('{salon}');
  const visit = selected && props.visits && nextVisitAt(props.visits, selected.salon.slug);
  const when = visit ? formatMoment(visit.start, visit.timezone, locale) : '';
  const label = fill(words.reserve, { when });
  const reserve = visit && selected ? reserveOne(api, visit.id, selected.productId) : null;

  async function nearest() {
    if (distances.size) return setOrder('nearest');
    setLocating(true);
    setDistanceError(false);
    try {
      const near = await clientLocation(true);
      if (!near) {
        setDistanceError(true);
        return;
      }
      const found = new Map<string, number>();
      await Promise.allSettled(
        offers.map(async ({ salon }) => {
          const list = await withNetworkTimeout(api.directory({ q: salon.name, near }));
          const km = list.items.find((s) => s.slug === salon.slug)?.distanceKm;
          if (km != null) found.set(salon.slug, km);
        }),
      );
      if (!found.size) setDistanceError(true);
      else {
        setDistances(found);
        setOrder('nearest');
      }
    } finally {
      setLocating(false);
    }
  }

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={{ paddingBottom: 18 }}>
        <View
          style={[
            styles.hero,
            surface,
            gallery ? { height: 60 } : photo && { aspectRatio: multi ? 1.55 : 1.16 },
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
            offers={p.offers}
            current={current}
            choose={choose}
            disabled={lock.busy}
            soldOut={t.shop.soldOut}
          />
          {!multi && current && <OldPrice offer={current} locale={locale} />}
          {!multi && current && <Text style={styles.price}>{price(current)}</Text>}
          {multi && (
            <>
              <View style={styles.row}>
                <Text role="heading" aria-level={2} style={styles.subtitle}>
                  {words.where} · {fill(t.shop.salons, { n: String(offers.length) })}
                </Text>
                <View style={styles.row}>
                  <Chip
                    compact
                    label={locating ? t.catalog.locating : words.nearest}
                    disabled={locating}
                    pressed={order === 'nearest'}
                    onPress={() => void nearest()}
                  />
                  {comparable && (
                    <Chip
                      compact
                      label={words.cheapest}
                      disabled={locating}
                      pressed={order === 'cheapest'}
                      onPress={() => {
                        setOrder('cheapest');
                        setDistanceError(false);
                      }}
                    />
                  )}
                </View>
              </View>
              {distanceError && (
                <Text role="status" style={styles.small}>
                  {words.noDistance}
                </Text>
              )}
              <View role="radiogroup" aria-label={words.where} style={{ gap: 12 }}>
                {sorted.map((o) => {
                  const active = selected?.productId === o.productId;
                  const km = distances.get(o.salon.slug);
                  return (
                    <Pressable
                      key={o.productId}
                      accessibilityRole="radio"
                      ref={(node) => {
                        if (node) radios.current.set(o.productId, node);
                        else radios.current.delete(o.productId);
                      }}
                      tabIndex={Platform.OS === 'web' ? (active && !lock.busy ? 0 : -1) : undefined}
                      onKeyDown={(event) => {
                        if (Platform.OS !== 'web' || lock.busy || !o.available) return;
                        const key = event.nativeEvent.key;
                        const forward = key === 'ArrowRight' || key === 'ArrowDown';
                        if (!forward && key !== 'ArrowLeft' && key !== 'ArrowUp') return;
                        event.preventDefault();
                        const next = adjacentOffer(sorted, o.productId, forward ? 1 : -1);
                        if (next) {
                          choose(next.productId);
                          radios.current.get(next.productId)?.focus();
                        }
                      }}
                      accessibilityState={{ checked: active, disabled: !o.available || lock.busy }}
                      aria-checked={active}
                      disabled={!o.available || lock.busy}
                      onPress={() => choose(o.productId)}
                      style={[styles.offer, active && styles.selected]}
                    >
                      <View
                        style={[
                          styles.radio,
                          active && styles.checked,
                          !o.available && { opacity: 0.55 },
                        ]}
                      />
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text style={styles.name}>{o.salon.name}</Text>
                        {comparable && o.available && o.priceGrosze === cheapest?.priceGrosze && (
                          <Text style={styles.deal}>
                            {words.cheapest.toLocaleLowerCase(locale)}
                          </Text>
                        )}
                        <Address api={api} offer={o} locale={locale} />
                        {km != null && (
                          <Text style={styles.small}>
                            {fill(t.catalog.distance, { km: formatKm(km, locale) })}
                          </Text>
                        )}
                      </View>
                      <View style={{ alignItems: 'flex-end', maxWidth: '40%' }}>
                        <OldPrice offer={o} locale={locale} />
                        <Text style={styles.name}>{price(o)}</Text>
                        <Text style={{ color: o.available ? colors.inStock : colors.danger }}>
                          {o.available ? words.stock : words.sold}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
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
                <Text style={{ fontSize: 16 }}>
                  {beforeSalon}
                  <Text style={styles.name}>{current.salon.name}</Text>
                  {afterSalon} ›
                </Text>
                {!multi && (
                  <Address key={current.productId} api={api} offer={current} locale={locale} />
                )}
              </Pressable>
              {selected && !selected.fulfillment?.includes('shipping') && (
                <Text style={styles.small}>{t.shop.pickup}</Text>
              )}
              {selected && selected.fulfillment?.includes('shipping') && (
                <Pressable
                  accessibilityRole="button"
                  disabled={lock.busy}
                  onPress={() => props.onDelivery(selected)}
                  style={styles.shipping}
                >
                  <Text style={styles.name}>{words.courier}</Text>
                  {selected.shippingPriceGrosze != null && (
                    <Text>{marketPrice(deliveryFee(selected), selected.currency, locale)} ›</Text>
                  )}
                </Pressable>
              )}
            </View>
          )}
          {props.visitStatus}
          {!selected && !reserved && (
            <Text role="status" style={styles.small}>
              {t.shop.soldOut}
            </Text>
          )}
          {selected && !reserved && (
            <Button
              kind="secondary"
              label={cartText[locale].pickup}
              disabled={lock.busy}
              onPress={() => props.onPickup(selected)}
            />
          )}
          {reserved ? (
            <Text role="alert" style={styles.name}>
              {fill(t.shop.reserved, { when: reserved })}
            </Text>
          ) : (
            selected &&
            reserve && (
              <ProductActionButton
                key={selected.productId}
                api={api}
                t={t}
                lock={lock}
                kind="secondary"
                label={label}
                a11yLabel={label + ', ' + p.name + ': ' + selected.salon.name}
                action={async (retry) => {
                  try {
                    const result = await reserve(retry);
                    if (
                      result.available.some(
                        (item) => item.id === selected.productId && !item.available,
                      )
                    )
                      props.onSoldOut(selected);
                    setReservations((previous) => new Map(previous).set(selected.productId, when));
                    props.onReserved(selected);
                  } catch (error) {
                    if (!(error instanceof ApiError && error.code === 'OUT_OF_STOCK')) throw error;
                    props.onSoldOut(selected);
                  }
                }}
              />
            )
          )}
          {!!p.description && <Text style={styles.description}>{p.description}</Text>}
        </View>
      </ScrollView>
      <View style={styles.footer}>
        {selected && (
          <View style={{ flex: 1 }}>
            <Button
              label={(inCart ? words.added : words.add) + ' · ' + price(selected)}
              disabled={lock.busy}
              onPress={() => props.onAdd(selected)}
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

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.card },
  hero: {
    width: '100%',
    padding: 12,
    alignItems: 'flex-start',
  },
  back: { backgroundColor: colors.card, borderRadius: 24 },
  body: { padding: 16, gap: 12 },
  type: { fontSize: 12, letterSpacing: 0.5, color: colors.muted },
  price: { fontSize: 24, fontWeight: '800' },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    maxWidth: '100%',
  },
  subtitle: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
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
  checked: { borderWidth: 6, borderColor: colors.ink },
  name: { maxWidth: '100%', fontWeight: '700', fontSize: 16 },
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
});
