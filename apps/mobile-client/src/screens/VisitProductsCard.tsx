import { checkoutCopy } from '@beauty/api-client/checkout';
import { CheckoutInfo } from './market/CheckoutInfo';
import { memo, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  TextInput,
  useWindowDimensions,
  Image,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSalonMarket } from '../clientMarket';
import { useLargeText } from './useLargeText';
import { SoftButton } from './booking/SoftButton';
import { PreviousProducts, usePreviousProducts } from './PreviousProducts';
import { usedLabels } from './usedLabels';
import { MarketAddress } from './MarketAddress';
import { productCount } from './marketWords';
import { ProductPhoto } from './market/ProductCard';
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
import { withTax } from '../clientTax';
import { formatDay, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import {
  cartText,
  salonShopProduct,
  usedProductLists,
  visitProductLists,
  invalidateProductLists,
  type recentReads,
} from '../shop';
import { Button, colors, ErrorText, Pressable } from '../ui';
import {
  quantityChange,
  removeReservations,
  visitRows,
  type VisitProductsApi,
} from '../visitQuantity';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { clockText } from '../us';
import { themedStyles, useTheme } from '../theme';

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

type ActionProps = {
  lock: ReturnType<typeof useProductLock>;
  api: ClientApi;
  t: Dictionary;
  label: string;
  a11yLabel: string;
  /** soft: a quiet button, for a choice among several. */
  kind?: 'link' | 'secondary' | 'soft';
  disabled?: boolean;
  action: ProductAction;
  refresh?: () => Promise<void>;
};
function useProductAction(props: ActionProps) {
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
  return { failure, press };
}

export function ProductActionButton(props: ActionProps) {
  const { lock, t } = props;
  const { failure, press } = useProductAction(props);
  const button = {
    label: failure ? t.retry : props.label,
    a11yLabel: failure ? `${t.retry}: ${props.a11yLabel}` : props.a11yLabel,
    disabled: lock.busy || props.disabled,
    onPress: () => void press(),
  };
  return (
    <>
      {failure ? <ErrorText>{failure.message}</ErrorText> : null}
      {props.kind === 'soft' ? (
        <SoftButton outline {...button} />
      ) : (
        <Button kind={props.kind} {...button} />
      )}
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

function checkVisitProducts(data: VisitProducts) {
  if (
    !Array.isArray(data?.reservations) ||
    !Array.isArray(data.available) ||
    data.reservations.some((r) => !r?.id || typeof r.name !== 'string') ||
    data.available.some((p) => !p?.id || typeof p.name !== 'string')
  ) {
    throw new TypeError('Incomplete visit products');
  }
  return data;
}

// Reject incomplete responses before they enter the shared cache.
async function readVisitProducts(this: VisitProductsApi, visitId: string) {
  return checkVisitProducts(await this.visitProducts(visitId));
}

type Props = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  /** The salon of a visit ahead: what it used last time is offered first. */
  salonSlug?: string;
  completed: boolean;
  showEmpty?: boolean;
  summaryOnly?: boolean;
  /** What the products put aside cost, for the visit's sum. */
  onTotal?: (grosze: number, taxed?: boolean) => void;
};
export const VisitProductsCard = memo(function VisitProductsCard(props: Props) {
  useTheme();
  return <VisitProductsContent key={props.visitId} {...props} />;
});

function VisitProductsContent(props: Props) {
  const { api, t, locale, visitId, onTotal } = props;
  const s = t.visitProducts;
  const [open, setOpen] = useState(false);
  const { data, setData, feedback, refresh } = useVisitProductList(
    api,
    visitId,
    t,
    visitProductLists,
    readVisitProducts,
  );
  const quantity = useVisitQuantity({ client: api, api, t, visitId, data, setData });
  const previous = usePreviousProducts(api, props.completed ? undefined : props.salonSlug, data);
  const total = data?.totalGrosze;
  const taxed = !!data?.plusTax;
  useEffect(() => {
    if (total === undefined) return;
    if (taxed) onTotal?.(total, true);
    else onTotal?.(total);
  }, [total, taxed, onTotal]);
  const { lock } = quantity;
  if (props.summaryOnly)
    return (
      (data && visitRows(data.reservations))
        ?.filter((row) => row.status === 'reserved')
        .map((row) => (
          <Text key={row.id} style={styles.name}>
            {row.name} × {row.quantity}
          </Text>
        )) ?? null
    );
  if (!data && !feedback && props.showEmpty)
    return (
      <Text style={{ color: colors.plain }} role="status">
        {t.loading}
      </Text>
    );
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
  const reserved = visitRows(data.reservations);
  if (reserved.length === 0 && (!data.canChange || data.available.length === 0))
    return props.showEmpty ? (
      <Text style={{ color: colors.plain }} role="status">
        {visitProductsWords[locale].empty}
      </Text>
    ) : null;
  const reservedStatus = props.completed ? s.statusPickup : s.statusReserved;
  const money = (n: number) => formatPrice(n, data.currency, locale);

  return (
    <View role="region" aria-label={s.title} style={styles.card} testID="visit-products">
      <Text role="heading" aria-level={2} style={styles.title}>
        {s.title}
      </Text>
      {feedback}
      {reserved.map((r) => (
        <View key={r.key} style={styles.row}>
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
                const current = retry
                  ? await withNetworkTimeout(readVisitProducts.call(api, visitId))
                  : data;
                const update = (list: VisitProducts) => setData(checkVisitProducts(list));
                setData(await removeReservations(api, visitId, current, r.ids, update));
              }}
            />
          ) : null}
        </View>
      ))}
      {reserved.length > 0 ? (
        <Text style={styles.muted}>
          {fill(s.total, { amount: withTax(money(data.totalGrosze), data.plusTax, locale) })}
        </Text>
      ) : null}
      {data.canChange && data.available.length > 0 ? (
        <>
          <PreviousProducts
            products={previous}
            currency={data.currency}
            quantity={quantity}
            t={t}
            locale={locale}
          />
          <Button kind="secondary" label={s.add} expanded={open} onPress={() => setOpen(!open)} />
          {open && (
            <VisitProductPicker
              data={data}
              quantity={quantity}
              t={t}
              locale={locale}
              close={() => setOpen(false)}
            />
          )}
          <Text style={styles.muted}>{s.pickup}</Text>
        </>
      ) : null}
    </View>
  );
}

/** One piece more or less for a visit, checked again after a lost answer. */
export function useVisitQuantity(options: {
  /** The app's client keeps the product lists of the other screens. */
  client: ClientApi;
  api: VisitProductsApi;
  t: Dictionary;
  visitId: string;
  data: VisitProducts | null;
  setData: (data: VisitProducts) => void;
}) {
  const { client, api, t, visitId, data, setData } = options;
  const s = t.visitProducts;
  const [failures, setFailures] = useState<Record<string, QuantityFailure>>({});
  const lock = useProductLock();
  async function change(productId: string, direction: 1 | -1) {
    if (!data || !lock.acquire()) return;
    const pending = failures[productId]?.change;
    const operation = pending ?? quantityChange(data, productId, direction);
    let failure: QuantityFailure | undefined;
    try {
      const current = pending
        ? await withNetworkTimeout(readVisitProducts.call(api, visitId))
        : data;
      setData(checkVisitProducts(await operation.run(api, visitId, current)));
    } catch (e) {
      const current = await withNetworkTimeout(readVisitProducts.call(api, visitId)).catch(
        () => null,
      );
      if (current) setData(current);
      if (!current || !operation.done(current)) {
        const soldOut =
          (e instanceof ApiError && e.code === 'OUT_OF_STOCK') ||
          (direction === 1 && current?.available.some((p) => p.id === productId && !p.available));
        if (soldOut && direction === 1 && !current) {
          setData({
            ...data,
            available: data.available.map((p) =>
              p.id === productId ? { ...p, available: false } : p,
            ),
          });
        }
        failure = soldOut
          ? { message: s.unavailable }
          : { message: errorText(e, t), change: operation };
      }
    } finally {
      setFailures((previous) => {
        const next = { ...previous };
        if (failure) next[productId] = failure;
        else delete next[productId];
        return next;
      });
      invalidateProductLists(client);
      lock.release();
    }
  }
  return { lock, failures, change };
}

/** The window with every product of the salon and its counters. */
export function VisitProductPicker({
  data,
  quantity: { lock, failures, change },
  t,
  locale,
  close,
}: {
  data: VisitProducts;
  quantity: ReturnType<typeof useVisitQuantity>;
  t: Dictionary;
  locale: Locale;
  close: () => void;
}) {
  return (
    <ProductPicker
      data={data}
      locale={locale}
      close={close}
      renderTile={(p, quantity, removable, singleColumn) => (
        <ProductTile
          product={p}
          singleColumn={singleColumn}
          price={withTax(formatPrice(p.priceGrosze, data.currency, locale), data.plusTax, locale)}
          quantity={quantity}
          removable={removable}
          t={t}
          locale={locale}
          busy={lock.busy}
          failure={failures[p.id]}
          change={(direction) => void change(p.id, direction)}
        />
      )}
    />
  );
}

type Product = VisitProducts['available'][number];

function ProductPicker({
  data,
  locale,
  close,
  renderTile,
}: {
  data: VisitProducts;
  locale: Locale;
  close: () => void;
  renderTile: (
    product: Product,
    quantity: number,
    removable: boolean,
    singleColumn: boolean,
  ) => React.ReactElement;
}) {
  const words = visitProductsWords[locale];
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const search = query.trim().toLocaleLowerCase(locale);
  const items = data.available.filter(
    (p) =>
      !search ||
      [p.name, p.brand].some((value) => value?.toLocaleLowerCase(locale).includes(search)),
  );
  const selected = data.reservations.filter(
    (r) => r.status === 'reserved' || r.status === 'handed',
  );
  const quantities = new Map<string, number>();
  const removable = new Set<string>();
  for (const r of selected) {
    if (!r.productId) continue;
    quantities.set(r.productId, (quantities.get(r.productId) ?? 0) + r.quantity);
    if (r.status === 'reserved') removable.add(r.productId);
  }
  const count = selected.reduce((sum, r) => sum + r.quantity, 0);

  const large = useLargeText();
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = large || width < 360 || fontScale > 1.3;
  const summary = (
    <View style={styles.summary} accessibilityLiveRegion="polite">
      <Text style={styles.muted}>{fill(words.count, { n: productCount(locale, count) })}</Text>
      <Text style={styles.name}>
        {fill(words.payment, {
          amount: withTax(
            formatPrice(data.totalGrosze, data.currency, locale),
            data.plusTax,
            locale,
          ),
        })}
      </Text>
    </View>
  );
  return (
    <Modal transparent onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={styles.sheet}
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          testID="visit-product-picker"
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text role="heading" style={[styles.usedTitle, { flex: 1 }]}>
              {words.picker}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={words.close}
              onPress={close}
              style={[styles.center, large && styles.largeTarget]}
            >
              <Text
                allowFontScaling={false}
                style={[styles.close, large && { width: 44, lineHeight: 44, borderRadius: 22 }]}
              >
                ×
              </Text>
            </Pressable>
          </View>
          <View style={[styles.search, focused && styles.focus]}>
            <View style={styles.lens}>
              <View style={styles.stem} />
            </View>
            <TextInput
              ref={input}
              accessibilityLabel={words.search}
              placeholder={words.search}
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoCorrect={false}
              returnKeyType="search"
              style={styles.input}
            />
            {query.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={words.clear}
                onPress={() => {
                  setQuery('');
                  input.current?.focus();
                }}
                style={[styles.center, large && styles.largeTarget]}
              >
                <Text style={styles.title}>×</Text>
              </Pressable>
            )}
          </View>
          <FlatList
            key={JSON.stringify([singleColumn, search])}
            keyboardShouldPersistTaps="handled"
            numColumns={singleColumn ? 1 : 2}
            ListFooterComponent={large ? summary : undefined}
            style={{ flex: 1 }}
            contentContainerStyle={styles.grid}
            data={items}
            keyExtractor={(p) => p.id}
            ListEmptyComponent={
              <Text role="status" style={styles.muted}>
                {words.noResults}
              </Text>
            }
            renderItem={({ item }) =>
              renderTile(item, quantities.get(item.id) ?? 0, removable.has(item.id), singleColumn)
            }
          />
          {!keyboard && (
            <View style={styles.footer}>
              {!large && summary}
              <Button label={words.done} onPress={close} />
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type QuantityFailure = { message: string; change?: ReturnType<typeof quantityChange> };

function ProductTile({
  product: p,
  singleColumn,
  quantity,
  removable,
  price,
  t,
  locale,
  busy,
  failure,
  change,
}: {
  product: Product;
  singleColumn: boolean;
  quantity: number;
  removable: boolean;
  price: string;
  t: Dictionary;
  locale: Locale;
  busy: boolean;
  failure?: QuantityFailure;
  change: (direction: 1 | -1) => void;
}) {
  const large = useLargeText();
  const added = quantity > 0;
  const plus = t.visitProducts.reserve + ': ' + p.name;
  const minus = cartText[locale].decrease + ': ' + p.name;
  const retry = failure?.change;
  const volume = p.name.match(/(?:^|[\s·,(-]+)(\d+(?:[.,]\d+)?)\s*(ml|мл)\)?$/i);
  const name = (volume?.index ? p.name.slice(0, volume.index).trim() : p.name).replace(
    /(\d)\s+(ml|мл)(?![a-zа-я])/gi,
    '$1\u00a0$2',
  );
  const details = [p.brand, volume?.index ? `${volume[1]}\u00a0${volume[2]}` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.cell, singleColumn && { width: '100%' }]}>
      <View style={styles.tile}>
        <View style={styles.image}>
          <ProductPhoto id={p.photoId} name={p.name} />
        </View>
        <Text accessibilityLabel={p.name} style={styles.tileName}>
          {name}
        </Text>
        {!!details && <Text style={styles.details}>{details}</Text>}
        {!p.available && !added && !failure && (
          <Text style={styles.muted}>{t.visitProducts.unavailable}</Text>
        )}
        <Text style={styles.tilePrice}>{price}</Text>
        <View style={[styles.counter, added && styles.selected]}>
          {added && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={minus}
                disabled={busy || !removable || !!retry}
                onPress={() => change(-1)}
                style={[styles.center, large && styles.largeTarget, !removable && styles.dim]}
              >
                <Text style={styles.sign}>−</Text>
              </Pressable>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.quantity}>
                {quantity}
              </Text>
            </>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={plus}
            accessibilityHint={!p.available ? t.visitProducts.unavailable : undefined}
            disabled={busy || !p.available || !!retry}
            onPress={() => change(1)}
            style={[
              styles.center,
              large && styles.largeTarget,
              !added && styles.full,
              !p.available && styles.dim,
            ]}
          >
            <Text style={[styles.sign, !added && styles.dark]}>+</Text>
          </Pressable>
        </View>
        {failure && <ErrorText>{failure.message}</ErrorText>}
        {retry && (
          <Button
            label={t.retry}
            a11yLabel={t.retry + ': ' + (retry.direction === 1 ? plus : minus)}
            disabled={busy}
            onPress={() => change(retry.direction)}
          />
        )}
      </View>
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
  timeZone,
  onDelivery,
}: Pick<Props, 'api' | 'visitId' | 'locale' | 't'> & {
  onBookNext: (preset: BookingPreset) => void;
  salon: ShopOffer['salon'];
  /** The salon's: the next visit reads "3:30 PM" in the USA. */
  timeZone?: string;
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
  /** The product whose ways of getting it are shown. */
  const [choosing, setChoosing] = useState('');
  const large = useLargeText();
  const words = visitProductsWords[locale];
  const [shop, setShop] = useState<Awaited<ReturnType<ClientApi['salonProducts']>>>();
  const hasAvailable = data?.products.some((p) => p.available);
  const { country, choose, ready } = useSalonMarket(!!hasAvailable);
  useEffect(() => {
    setShop(undefined);
    if (!hasAvailable || !ready) return;
    const controller = new AbortController();
    void withNetworkTimeout(api.salonProducts(salon.slug, controller.signal, country)).then(
      (result) => {
        if (!controller.signal.aborted && result.fulfillment?.includes('shipping')) setShop(result);
      },
      () => {},
    );
    return () => controller.abort();
  }, [api, salon.slug, hasAvailable, ready, country]);
  const s = t.visitProducts;
  if (!data)
    return (
      feedback && (
        <View role="region" aria-label={s.usedTitle} style={styles.card}>
          <Text role="heading" aria-level={2} style={styles.title}>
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
      <Text role="heading" aria-level={2} style={styles.title}>
        {words.title}
      </Text>
      {feedback}
      {hasAvailable && choose && <MarketAddress t={t} locale={locale} />}
      {data.products.map((p) => {
        const item = shop?.products.find((item) => item.id === p.id && item.available);
        const delivery =
          shop && item && p.available ? salonShopProduct(salon, shop, item).offers[0] : undefined;
        const open = choosing === p.id;
        // Collected now, it can still be put aside for next time as well.
        const left = p.available && !p.reservedForNext;
        return (
          <View key={p.id} style={styles.item}>
            <View style={[styles.row, large ? styles.stackedRow : { flexWrap: 'nowrap' }]}>
              <ProductDetails
                name={p.name}
                photoId={p.photoId}
                brand={p.brand}
                amount={p.priceGrosze}
                currency={data.currency}
                locale={locale}
                available={p.available || !!p.pickupStatus || p.reservedForNext}
                status={s.unavailable}
              />
              {left ? (
                <View>
                  <SoftButton
                    label={usedLabels[locale].reserve}
                    a11yLabel={`${usedLabels[locale].reserve}: ${p.name}`}
                    expanded={open}
                    disabled={lock.busy}
                    onPress={() => setChoosing(open ? '' : p.id)}
                  />
                </View>
              ) : null}
            </View>
            {p.pickupStatus ? (
              <Text role="status" style={styles.saved}>
                {p.pickupStatus === 'handed' ? s.statusHanded : s.pickupOrdered}
              </Text>
            ) : null}
            {p.reservedForNext ? (
              <Text role="status" style={styles.saved}>
                {next
                  ? fill(s.savedForNext, {
                      when: `${clockText(next.time, locale, timeZone)} · ${formatDay(next.date, locale, timeZone)}`,
                    })
                  : s.chosenForNext}
              </Text>
            ) : null}
            {open && left ? (
              <View style={styles.choices}>
                {p.description ? <Text style={styles.muted}>{p.description}</Text> : null}
                {p.pickupStatus ? null : (
                  <>
                    <CheckoutInfo locale={locale} items={[p]} />
                    <ProductActionButton
                      kind="soft"
                      lock={lock}
                      api={api}
                      t={t}
                      refresh={refresh}
                      label={checkoutCopy[locale].order}
                      a11yLabel={`${checkoutCopy[locale].order}: ${p.name}`}
                      action={async () => {
                        await update(p.id, order(p.id, 'orderPickup'));
                        setChoosing('');
                      }}
                    />
                  </>
                )}
                {p.reservedForNext ? null : (
                  <ProductActionButton
                    kind="soft"
                    lock={lock}
                    api={api}
                    t={t}
                    refresh={refresh}
                    label={s.saveForNext}
                    a11yLabel={`${s.saveForNext}: ${p.name}`}
                    action={async () => {
                      await update(p.id, order(p.id, 'reserveForNext'));
                      setChoosing('');
                    }}
                  />
                )}
                {delivery && (
                  <SoftButton
                    outline
                    label={bookingProductsWords[locale].delivery}
                    a11yLabel={`${bookingProductsWords[locale].delivery}: ${p.name}`}
                    disabled={lock.busy}
                    onPress={() => onDelivery(delivery, p.name)}
                  />
                )}
              </View>
            ) : null}
          </View>
        );
      })}
      <Text style={styles.muted}>{s.payAtPickup}</Text>
      {/* Booking again is a card of its own; here it is only for what waits for the next visit. */}
      {!next && data.products.some((p) => p.reservedForNext) && (
        <>
          <Text style={styles.muted}>
            {s.noNext} {s.bookNextHint}
          </Text>
          <Button
            kind="link"
            label={s.bookNext}
            disabled={lock.busy}
            onPress={() =>
              onBookNext({
                serviceId: data.rebook.serviceId,
                staffId: data.rebook.staffId,
                productsSavedForNext: true,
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
  brand?: string | null;
  amount: number;
  currency: string;
  locale: Locale;
  available?: boolean;
  status: string;
}) {
  useTheme();
  const large = useLargeText();
  const price = formatPrice(amount, currency, locale);
  return (
    <>
      {photoId ? (
        <Image
          accessible
          accessibilityLabel={name}
          resizeMethod="resize"
          source={{ uri: `${API_URL}/v1/public/photos/${photoId}` }}
          style={styles.photo}
        />
      ) : null}
      <View style={[styles.grow, large && { flexBasis: '100%' }]}>
        <Text style={styles.name}>
          {quantity && quantity > 1 ? `${name} × ${quantity}` : name}
          {brand ? <Text style={styles.muted}> · {brand}</Text> : null}
        </Text>
        {available === undefined ? (
          <>
            <Text style={styles.price}>{price}</Text>
            <Text style={styles.muted}>{status}</Text>
          </>
        ) : (
          <Text role={!available ? 'status' : undefined} style={styles.muted}>
            {price}
            {!available ? ` · ${status}` : ''}
          </Text>
        )}
      </View>
    </>
  );
});

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)' },
  sheet: {
    height: '93%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    gap: 8,
  },
  handle: {
    alignSelf: 'center',
    height: 5,
    width: 40,
    borderRadius: 3,
    backgroundColor: colors.line,
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 14 },
  largeTarget: { minWidth: 44, minHeight: 44 },
  center: { alignItems: 'center', justifyContent: 'center' },
  close: {
    textAlign: 'center',
    width: 32,
    lineHeight: 32,
    color: colors.plain,
    fontSize: 19,
    backgroundColor: colors.background,
    borderRadius: 16,
    overflow: 'hidden',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    paddingLeft: 14,
    borderRadius: 14,
    minHeight: 48,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  focus: { backgroundColor: colors.card, borderColor: colors.ink },
  lens: { width: 10, height: 10, borderWidth: 1, borderRadius: 5, borderColor: colors.muted },
  stem: {
    position: 'absolute',
    width: 5,
    height: 1,
    left: -4,
    bottom: -2,
    transform: [{ rotate: '-45deg' }],
    backgroundColor: colors.muted,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: colors.ink,
    fontSize: 16,
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  grid: { paddingHorizontal: 14, paddingBottom: 8 },
  cell: { width: '50%', paddingHorizontal: 6, paddingBottom: 12 },
  tile: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    padding: 10,
    gap: 4,
  },
  image: {
    height: 112,
    backgroundColor: colors.photoSurface,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 4,
  },
  counter: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.background,
  },
  selected: { backgroundColor: colors.accent },
  full: { flex: 1 },
  dim: { opacity: 0.45 },
  sign: { fontSize: 22, color: colors.onAccent },
  dark: { color: colors.ink },
  quantity: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
    color: colors.onAccent,
  },
  tileName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  details: { fontSize: 13, color: colors.muted },
  tilePrice: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 'auto' },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 30,
    borderTopWidth: 1,
    borderColor: colors.line,
    gap: 10,
  },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 6,
  },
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
  item: { gap: 6 },
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', flexWrap: 'nowrap' },
  choices: { gap: 8, paddingBottom: 6 },
  saved: { fontSize: 14, fontWeight: '600', color: colors.success },
  usedTitle: { fontSize: 22, fontWeight: '700', color: colors.ink },
  photo: { width: 48, height: 48, borderRadius: 8 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  price: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
}));
