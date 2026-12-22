import { memo, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { BookingPreset } from '../booking';
import { bookingProductsWords } from './bookingProductsWords';
import { visitProductsWords } from './visitProductsWords';
import {
  ApiError,
  type UsedProducts,
  type ShopOffer,
  type ClientApi,
  type Locale,
  type VisitProducts,
} from '../api';
import { API_URL } from '../config';
import { errorText } from '../errors';
import { formatDay, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import {
  salonShopProduct,
  usedProductLists,
  visitProductLists,
  invalidateProductLists,
  type recentReads,
} from '../shop';
import { Button, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';

// Keep the last successful list on screen if a refresh fails.
export function useVisitProductList<T>(
  api: ClientApi,
  visitId: string,
  t: Dictionary,
  cache: ReturnType<typeof recentReads<T>>,
  read: (this: ClientApi, id: string) => Promise<T>,
) {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailure(null);
    cache
      .read(api, visitId, () => withNetworkTimeout(read.call(api, visitId)))
      .then(
        (items) => {
          if (live) setData(items);
        },
        (e) => {
          if (live) setFailure({ cause: e });
        },
      );
    return () => {
      live = false;
    };
  }, [api, visitId, cache, read, attempt]);
  const feedback = failure ? (
    <View>
      <ErrorText>{errorText(failure.cause, t)}</ErrorText>
      <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
    </View>
  ) : null;
  const refresh = async () => setData(await withNetworkTimeout(read.call(api, visitId)));
  return { data, setData, feedback, refresh };
}

// Visit mutations return the whole list. Serialize them so an older response cannot undo
// another row's update, including taps delivered before React renders the disabled state.
export function useProductLock() {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    acquire() {
      if (active.current) return false;
      active.current = true;
      setBusy(true);
      return true;
    },
    release() {
      active.current = false;
      setBusy(false);
    },
  };
}

type ProductAction = (retry: boolean) => Promise<void>;

export function ProductActionButton(props: {
  lock: ReturnType<typeof useProductLock>;
  api: ClientApi;
  t: Dictionary;
  label: string;
  a11yLabel: string;
  kind?: 'link' | 'secondary';
  disabled?: boolean;
  action: ProductAction;
  refresh?: () => Promise<void>;
}) {
  const { lock, t } = props;
  const [failure, setFailure] = useState<{ message: string; action: ProductAction } | null>(null);
  async function press() {
    if (!lock.acquire()) return;
    // Keep the original reservation snapshot even if a different row has since changed.
    const action = failure?.action ?? props.action;
    try {
      await action(Boolean(failure));
      setFailure(null);
    } catch (e) {
      setFailure({ message: errorText(e, t), action });
      await props.refresh?.().catch(() => undefined);
    } finally {
      invalidateProductLists(props.api);
      lock.release();
    }
  }
  return (
    <>
      {failure ? <ErrorText>{failure.message}</ErrorText> : null}
      <Button
        kind={props.kind}
        label={failure ? t.retry : props.label}
        a11yLabel={failure ? `${t.retry}: ${props.a11yLabel}` : props.a11yLabel}
        disabled={lock.busy || props.disabled}
        onPress={() => void press()}
      />
    </>
  );
}

// A POST creates a new reservation even when a previous response was lost. Compare IDs
// before replaying it, since the client may already have reserved this product earlier.
export function reserveOne(
  api: ClientApi,
  visitId: string,
  productId: string,
  before?: VisitProducts,
) {
  return async (retry: boolean) => {
    if (!before) before = await withNetworkTimeout(api.visitProducts(visitId));
    else if (retry) {
      const previousIds = new Set(before.reservations.map((r) => r.id));
      const current = await withNetworkTimeout(api.visitProducts(visitId));
      if (current.reservations.some((r) => r.productId === productId && !previousIds.has(r.id)))
        return current;
    }
    return withNetworkTimeout(api.reserveProduct(visitId, productId));
  };
}

// Both used-product cards can be reopened or collapse the pickup confirmation.
// Keep the uncertain action on the card even when its button unmounts.
export function usedProductOrder(api: ClientApi, visitId: string) {
  const uncertain = new Set<string>();
  return async (productId: string, method: 'orderPickup' | 'reserveForNext') => {
    const key = method + ':' + productId;
    if (uncertain.has(key)) {
      const current = await withNetworkTimeout(api.usedProducts(visitId));
      const item = current.products.find((p) => p.id === productId);
      if (
        !item ||
        !item.available ||
        (method === 'orderPickup' ? item.pickupStatus : item.reservedForNext)
      ) {
        uncertain.delete(key);
        return current;
      }
    }
    uncertain.add(key);
    const saved = await withNetworkTimeout(api[method](visitId, productId));
    uncertain.delete(key);
    return saved;
  };
}

/**
 * Task Q3 (screen B in the app): "Produkty do odbioru" in the visit card of "Moje wizyty" — what
 * I put aside for this visit, and "+ Dodaj produkt do tej wizyty" (folded) with the salon's
 * products; "Odbiorę przy wizycie" puts one aside, paid at the salon. Nothing is shown when the
 * salon has no products for clients and nothing was put aside — the visit card stays as it was.
 */
type Props = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  completed: boolean;
  showEmpty?: boolean;
  summaryOnly?: boolean;
};
export const VisitProductsCard = memo(function VisitProductsCard(props: Props) {
  return <VisitProductsContent key={props.visitId} {...props} />;
});

function VisitProductsContent(props: Props) {
  const { api, t, locale, visitId } = props;
  const s = t.visitProducts;
  const [open, setOpen] = useState(false);
  // Collapsing the list unmounts its buttons. Keep the pre-write IDs until reconciled.
  const pendingReservations = useRef(new Map<string, VisitProducts>());
  const lock = useProductLock();
  const { data, setData, feedback, refresh } = useVisitProductList(
    api,
    visitId,
    t,
    visitProductLists,
    api.visitProducts,
  );
  if (props.summaryOnly)
    return (
      data?.reservations
        .filter((row) => row.status === 'reserved')
        .map((row) => (
          <Text key={row.id} style={styles.name}>
            {row.name} × {row.quantity}
          </Text>
        )) ?? null
    );
  if (!data && !feedback && props.showEmpty) return <Text role="status">{t.loading}</Text>;
  if (!data)
    return (
      feedback && (
        <View role="region" aria-label={s.title} style={styles.card}>
          <Text role="heading" aria-level={2} style={styles.title}>
            {s.title}
          </Text>
          {feedback}
        </View>
      )
    );
  const reserved = data.reservations.filter((r) => r.status !== 'cancelled');
  if (reserved.length === 0 && (!data.canChange || data.available.length === 0))
    return props.showEmpty ? <Text role="status">{visitProductsWords[locale].empty}</Text> : null;
  const reservedStatus = props.completed ? s.statusPickup : s.statusReserved;
  const money = (n: number) => formatPrice(n, data.currency, locale);

  return (
    <View role="region" aria-label={s.title} style={styles.card} testID="visit-products">
      <Text role="heading" aria-level={2} style={styles.title}>
        {s.title}
      </Text>
      {feedback}
      {reserved.map((r) => (
        <View key={r.id} style={styles.row}>
          <ProductDetails
            name={r.name}
            photoId={r.photoId}
            quantity={r.quantity}
            amount={r.totalGrosze}
            currency={data.currency}
            locale={locale}
            status={
              r.status === 'reserved'
                ? reservedStatus
                : r.status === 'handed'
                  ? s.statusHanded
                  : s.statusExpired
            }
          />
          {data.canChange && r.status === 'reserved' ? (
            <ProductActionButton
              api={api}
              t={t}
              lock={lock}
              refresh={refresh}
              kind="link"
              label={s.giveBack}
              a11yLabel={`${s.giveBack}: ${r.name}`}
              action={async (retry) => {
                if (retry) {
                  const current = await withNetworkTimeout(api.visitProducts(visitId));
                  if (
                    !current.reservations.some(
                      (item) => item.id === r.id && item.status === 'reserved',
                    )
                  ) {
                    setData(current);
                    return;
                  }
                }
                setData(await withNetworkTimeout(api.unreserveProduct(visitId, r.id)));
              }}
            />
          ) : null}
        </View>
      ))}
      {reserved.length > 0 ? (
        <Text style={styles.muted}>{fill(s.total, { amount: money(data.totalGrosze) })}</Text>
      ) : null}
      {data.canChange && data.available.length > 0 ? (
        <>
          <Button kind="secondary" label={s.add} expanded={open} onPress={() => setOpen(!open)} />
          {open
            ? data.available.map((p) => (
                <View key={p.id} style={styles.row}>
                  <ProductDetails
                    name={p.name}
                    photoId={p.photoId}
                    brand={p.brand}
                    amount={p.priceGrosze}
                    currency={data.currency}
                    locale={locale}
                    available={p.available}
                    status={s.unavailable}
                  />
                  <ProductActionButton
                    api={api}
                    t={t}
                    lock={lock}
                    refresh={refresh}
                    kind="secondary"
                    label={s.reserve}
                    a11yLabel={`${s.reserve}: ${p.name}`}
                    disabled={!p.available}
                    action={async () => {
                      const pending = pendingReservations.current;
                      const previous = pending.get(p.id);
                      if (!previous) pending.set(p.id, data);
                      setData(await reserveOne(api, visitId, p.id, previous ?? data)(!!previous));
                      pending.delete(p.id);
                    }}
                  />
                </View>
              ))
            : null}
          <Text style={styles.muted}>{s.pickup}</Text>
        </>
      ) : null}
    </View>
  );
}

export function CompletedVisitProducts({
  api,
  visitId,
  locale,
  t,
  onBookNext,
  salon,
  onDelivery,
}: Pick<Props, 'api' | 'visitId' | 'locale' | 't'> & {
  onBookNext: (preset: BookingPreset) => void;
  salon: ShopOffer['salon'];
  onDelivery: (offer: ShopOffer, productName: string) => void;
}) {
  const { data, setData, feedback, refresh } = useVisitProductList(
    api,
    visitId,
    t,
    usedProductLists,
    api.usedProducts,
  );
  const lock = useProductLock();
  const [order] = useState(() => usedProductOrder(api, visitId));
  const words = visitProductsWords[locale];
  const [shop, setShop] = useState<Awaited<ReturnType<ClientApi['salonProducts']>>>();
  const hasAvailable = data?.products.some((p) => p.available);
  useEffect(() => {
    if (!hasAvailable) return;
    const controller = new AbortController();
    void withNetworkTimeout(api.salonProducts(salon.slug, controller.signal)).then(
      (result) => {
        if (!controller.signal.aborted && result.fulfillment?.includes('shipping')) setShop(result);
      },
      () => {},
    );
    return () => controller.abort();
  }, [api, salon.slug, hasAvailable]);
  const s = t.visitProducts;
  if (!data)
    return (
      feedback && (
        <View role="region" aria-label={s.usedTitle} style={styles.card}>
          <Text role="heading" aria-level={2} style={styles.usedTitle}>
            {words.title}
          </Text>
          {feedback}
        </View>
      )
    );
  if (!data.products.length) return null;
  const next = data.nextVisit;
  async function update(productId: string, request: Promise<UsedProducts>) {
    try {
      setData(await request);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'OUT_OF_STOCK')) throw e;
      setData(
        (current) =>
          current && {
            ...current,
            products: current.products.map((p) =>
              p.id === productId ? { ...p, available: false } : p,
            ),
          },
      );
    }
  }
  return (
    <View role="region" aria-label={s.usedTitle} style={styles.card} testID="used-products">
      <Text role="heading" aria-level={2} style={styles.usedTitle}>
        {words.title}
      </Text>
      {feedback}
      {data.products.map((p) => {
        const item = shop?.products.find((item) => item.id === p.id && item.available);
        const delivery =
          shop && item && p.available ? salonShopProduct(salon, shop, item).offers[0] : undefined;
        return (
          <View key={p.id} style={styles.item}>
            <View style={styles.row}>
              <ProductDetails
                name={p.name}
                photoId={p.photoId}
                brand={p.brand}
                amount={p.priceGrosze}
                currency={data.currency}
                locale={locale}
                featured
                available={p.available || !!p.pickupStatus || p.reservedForNext}
                status={s.unavailable}
              />
            </View>
            {p.description ? <Text style={styles.muted}>{p.description}</Text> : null}
            {p.pickupStatus ? (
              <Text role="status">
                {p.pickupStatus === 'handed' ? s.statusHanded : s.pickupOrdered}
              </Text>
            ) : (
              <ProductActionButton
                lock={lock}
                api={api}
                t={t}
                refresh={refresh}
                disabled={!p.available}
                label={words.pickup}
                a11yLabel={`${words.pickup}: ${p.name}`}
                action={() => update(p.id, order(p.id, 'orderPickup'))}
              />
            )}
            {p.reservedForNext ? (
              <Text role="status">
                {next
                  ? fill(s.savedForNext, { when: `${next.time} · ${formatDay(next.date, locale)}` })
                  : s.chosenForNext}
              </Text>
            ) : (
              <ProductActionButton
                kind="link"
                lock={lock}
                api={api}
                t={t}
                refresh={refresh}
                disabled={!p.available}
                label={s.saveForNext}
                a11yLabel={`${s.saveForNext}: ${p.name}`}
                action={() => update(p.id, order(p.id, 'reserveForNext'))}
              />
            )}
            {delivery && (
              <Button
                kind="secondary"
                label={bookingProductsWords[locale].delivery}
                a11yLabel={`${bookingProductsWords[locale].delivery}: ${p.name}`}
                disabled={lock.busy}
                onPress={() => onDelivery(delivery, p.name)}
              />
            )}
          </View>
        );
      })}
      <Text style={styles.muted}>{s.payAtPickup}</Text>
      {!next && (
        <>
          <Text style={styles.muted}>
            {s.noNext}
            {data.products.some((p) => p.reservedForNext) ? ` ${s.bookNextHint}` : ''}
          </Text>
          <Button
            kind="link"
            label={s.bookNext}
            disabled={lock.busy}
            onPress={() =>
              onBookNext({
                serviceId: data.rebook.serviceId,
                staffId: data.rebook.staffId,
                productsSavedForNext: data.products.some((p) => p.reservedForNext),
              })
            }
          />
        </>
      )}
    </View>
  );
}

const ProductDetails = memo(function ProductDetails({
  name,
  photoId,
  quantity,
  featured,
  brand,
  amount,
  currency,
  locale,
  available,
  status,
}: {
  name: string;
  photoId: string | null;
  quantity?: number;
  featured?: boolean;
  brand?: string | null;
  amount: number;
  currency: string;
  locale: Locale;
  available?: boolean;
  status: string;
}) {
  const price = formatPrice(amount, currency, locale);
  return (
    <>
      {photoId ? (
        <Image
          accessible
          accessibilityLabel={name}
          resizeMethod="resize"
          source={{ uri: `${API_URL}/v1/public/photos/${photoId}` }}
          style={featured ? styles.usedPhoto : styles.photo}
        />
      ) : null}
      <View style={styles.grow}>
        <Text style={featured ? styles.usedName : styles.name}>
          {quantity && quantity > 1 ? `${name} × ${quantity}` : name}
          {brand ? <Text style={styles.muted}> · {brand}</Text> : null}
        </Text>
        {available === undefined ? (
          <>
            <Text style={styles.price}>{price}</Text>
            <Text style={styles.muted}>{status}</Text>
          </>
        ) : (
          <Text role={featured && !available ? 'status' : undefined} style={styles.muted}>
            {price}
            {!available ? ` · ${status}` : ''}
          </Text>
        )}
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  row: {
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  grow: { flexGrow: 1, flexShrink: 1, gap: 2, flexBasis: 140, minWidth: 0 },
  item: { gap: 8 },
  usedTitle: { fontSize: 22, fontWeight: '700', color: colors.ink },
  usedName: { fontSize: 18, fontWeight: '600', color: colors.ink },
  usedPhoto: { width: 80, height: 80, borderRadius: 12 },
  photo: { width: 48, height: 48, borderRadius: 8 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  price: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
