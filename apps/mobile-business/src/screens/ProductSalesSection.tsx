import { changeSaleStaff } from '../orderSales';
import { SaleCredit } from './OrderSheet';
import { type ReactNode, useLayoutEffect, memo, useMemo, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ProductList,
  type VisitProductSales,
} from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { visitSaleProducts, type VisitSaleProduct } from '../stock';
import type { Cart, CartLine } from '../counterSale';
import { Button, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { reservations } from './ShippingOrderRow';
import { saleProductsWords } from './saleProductsWords';
import { usedProductsWords } from './usedProductsWords';
import { BillSales } from './BillSales';
import { SaleSheet } from './SaleSheet';
import { ProductPickerSheet } from './ProductPickerSheet';
import { UsedProductsRow } from './UsedProductsRow';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';
import { themedStyles } from '../theme';

// Validate before caching or publishing a total. A malformed write response
// needs the same reconciliation as a lost response.
function checkedSales(value: VisitProductSales): VisitProductSales {
  if (
    !Array.isArray(value?.sales) ||
    !Number.isSafeInteger(value.totalGrosze) ||
    (value.usedProductIds !== undefined && !Array.isArray(value.usedProductIds))
  )
    throw new Error('Invalid visit product sales');
  const ids = new Set<string>();
  let total = 0;
  for (const row of value.sales) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      ids.has(row.id) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      (row.productId !== null && (typeof row.productId !== 'string' || !row.productId.trim())) ||
      !validSeller(row.saleStaffId, row.saleStaffName) ||
      !Number.isSafeInteger(row.quantity) ||
      row.quantity <= 0 ||
      !Number.isSafeInteger(row.unitPriceGrosze) ||
      row.unitPriceGrosze < 0 ||
      !Number.isSafeInteger(row.totalGrosze) ||
      row.totalGrosze !== row.quantity * row.unitPriceGrosze
    )
      throw new Error('Invalid visit product sale');
    ids.add(row.id);
    total += row.totalGrosze;
  }
  if (total !== value.totalGrosze) throw new Error('Invalid visit product sales total');
  return value;
}

function validSeller(id: unknown, name: unknown) {
  if (id != null && (typeof id !== 'string' || !id.trim())) return false;
  // A display name may be supplied even without a staff identifier.
  if (name == null) return id == null;
  return typeof name === 'string' && !!name.trim();
}

function quantity(sales: VisitProductSales, productId: string) {
  return sales.sales.reduce(
    (sum, row) => sum + (row.productId === productId ? row.quantity : 0),
    0,
  );
}

export const inventoryCache = new SalonReadCache<ProductList>();
const catalogueCache = new SalonReadCache<VisitSaleProduct[]>();
const salesCache = new SalonReadCache<VisitProductSales>();
type SellerChange = { saleId: string; saleStaffId: string | null };
function sellerMatches(sales: VisitProductSales, change: SellerChange) {
  return sales.sales.some(
    (row) => row.id === change.saleId && row.saleStaffId === change.saleStaffId,
  );
}

type PendingSale =
  | SellerChange
  | { removedId: string }
  | { id: string; before: number; count?: number; confirmed?: () => void };
const pendingSales = new WeakMap<SalonChoice, Map<string, PendingSale>>();
const salesWrites = new PendingVisitWrites();

export function invalidateSaleStock(salon: SalonChoice, salesChanged: boolean) {
  reservations.open.clear(salon);
  reservations.done.clear(salon);
  inventoryCache.clear(salon);
  catalogueCache.clear(salon);
  if (salesChanged) salesCache.clear(salon);
}

/** A read joined from the screen just left is given up with that screen: then read it here. */
async function readAfterJoined<T>(
  cache: SalonReadCache<T>,
  salon: SalonChoice,
  fetchValue: () => Promise<T>,
  key?: string,
) {
  let own = false;
  const read = () =>
    cache.read(
      salon,
      () => {
        own = true;
        return fetchValue();
      },
      key,
    );
  return read().catch((cause: unknown) => {
    if (own) throw cause;
    return read();
  });
}

function readCatalogue(api: BusinessApi, salon: SalonChoice) {
  return readAfterJoined(catalogueCache, salon, async () => {
    const list = await withNetworkTimeout(api.products(salon.orgId, salon.locationId));
    return visitSaleProducts(list);
  });
}

type ProductSalesProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  appointmentId: string;
  canChange: boolean;
  completed: boolean;
  visitStaffId?: string;
  placeUsedProducts?: (card: ReactNode) => void;
  /** Before the visit starts: only products already marked, no empty card. */
  hideEmptyUsed?: boolean;
  /** The visit shows only the total; the list with its buttons is elsewhere. */
  totalOnly?: boolean;
  onRemoved?: () => void;
  onTotal?: (value: number) => void;
  /** The bill of an open visit: its products and, for whoever may sell, "Sale +". */
  placeSales?: (bill: ReactNode) => void;
  maySell?: boolean;
  /** Before the first sale of a confirmed visit: marks it as "came". False: that did not work. */
  prepare?: () => Promise<unknown>;
  /** True while the sum of the bill is not known for sure, so nobody pays the old one. */
  onBusy?: (busy: boolean) => void;
  onSales?: (sales: VisitProductSales) => void;
};

/**
 * Task 396: "Produkty" in the card of a visit that took place: «Usuń» removes a mistake. Not part
 * of the visit price, loyalty points or discounts.
 * One "+ Produkt" button opens the search sheet (a name or a barcode, typed or scanned); a tap on
 * a product there notes one piece sold.
 */
export const ProductSalesSection = memo(function ProductSalesSection(props: ProductSalesProps) {
  // A new visit must never inherit totals, open pickers or pending controls.
  const { salon, appointmentId } = props;
  const key = JSON.stringify([salon.orgId, salon.locationId, appointmentId]);
  return <VisitSales key={key} {...props} />;
});

function VisitSales(props: ProductSalesProps) {
  const { api, t, salon, appointmentId, canChange } = props;
  const p = t.products;
  const words = usedProductsWords[props.locale];
  const [products, setProducts] = useState<VisitSaleProduct[]>([]);
  const [sales, setSales] = useState<VisitProductSales | null>(null);
  const { onTotal, onSales, onRemoved } = props;
  // In the same commit as the end of the sale: the old sum is never offered for payment.
  useLayoutEffect(() => {
    if (!sales) return;
    onTotal?.(sales.totalGrosze);
    onSales?.(sales);
  }, [sales, onTotal, onSales]);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readFailure, setReadFailure] = useState<{ cause: unknown; attempt: number } | null>(null);
  const [catalogueAttempt, setCatalogueAttempt] = useState(0);
  const [catalogueFailure, setCatalogueFailure] = useState<{
    cause: unknown;
    attempt: number;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const submitting = useRef(false);
  const [writing, setWriting] = useState(false);
  const [refreshingCatalogue, setRefreshingCatalogue] = useState(false);
  const [cart, setCart] = useState<Cart>({});
  const [cartOpen, setCartOpen] = useState(false);
  const addingCart = useRef(false);
  const [cartBusy, setCartBusy] = useState(false);
  const busy = writing || checking || refreshingCatalogue || cartBusy;
  const unsure = writing || checking || cartBusy;
  const { onBusy } = props;
  useLayoutEffect(() => {
    if (!unsure || !onBusy) return;
    onBusy(true);
    return () => onBusy(false);
  }, [unsure, onBusy]);
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  /** The sales when the sale sheet was opened (null: closed), to say what was added since. */
  const [saleStart, setSaleStart] = useState<VisitProductSales | null>(null);
  const checkUsed = useRef(false);
  const [usedError, setUsedError] = useState('');
  // The sale buttons and picker display the same prices throughout a visit.
  const money = useMemo(() => {
    const prices = new Map<number, string>();
    return (amount: number) => {
      const known = prices.get(amount);
      if (known !== undefined) return known;
      const price = formatPrice(amount, salon.currency, props.locale);
      prices.set(amount, price);
      return price;
    };
  }, [salon.currency, props.locale]);
  const usedProducts = useMemo(() => {
    const ids = new Set(sales?.usedProductIds);
    return ids.size ? products.filter((product) => ids.has(product.id)) : [];
  }, [products, sales?.usedProductIds]);

  const lifetime = useScreenLifetime(salon, appointmentId);

  useEffect(() => {
    // Clients can reserve shop products between visits without a write from this app.
    const cached = catalogueCache.peek(salon);
    if (!cached || cached.some((product) => product.inSalonShop || product.reserved > 0)) {
      catalogueCache.clear(salon);
    }
  }, [salon, appointmentId]);

  useEffect(() => {
    let active = true;
    async function load() {
      await salesWrites.waitFor(salon, appointmentId);
      if (!active) return;
      const sold = await readAfterJoined(
        salesCache,
        salon,
        () =>
          withNetworkTimeout(api.productSales(salon.orgId, salon.locationId, appointmentId)).then(
            checkedSales,
          ),
        appointmentId,
      );
      if (!active) return;
      const pending = pendingSales.get(salon)?.get(appointmentId);
      if (pending && 'saleStaffId' in pending) {
        if (sellerMatches(sold, pending)) setError('');
      } else if (pending && 'removedId' in pending) {
        if (!sold.sales.some((row) => row.id === pending.removedId)) {
          setError('');
          onRemoved?.();
        }
      } else if (pending && quantity(sold, pending.id) > pending.before) {
        pending.confirmed?.();
        setError('');
      }
      pendingSales.get(salon)?.delete(appointmentId);
      setChecking(false);
      setSales(sold);
      setReadFailure(null);
    }
    void load().catch((cause: unknown) => {
      if (!active) return;
      setSaleStart(null);
      setCartOpen(false);
      setReadFailure({ cause, attempt: readAttempt });
    });
    return () => {
      active = false;
    };
  }, [api, salon, appointmentId, canChange, readAttempt, onRemoved]);

  useEffect(() => {
    if (!canChange) return;
    let active = true;
    void salesWrites.waitFor(salon, appointmentId).then(async () => {
      if (!active) return;
      try {
        const list = await readCatalogue(api, salon);
        if (!active) return;
        setProducts(list);
        setRefreshingCatalogue(false);
        setCatalogueFailure(null);
      } catch (cause) {
        if (active) setCatalogueFailure({ cause, attempt: catalogueAttempt });
      }
    });
    return () => {
      active = false;
    };
  }, [api, salon, appointmentId, canChange, catalogueAttempt]);

  const run = async (
    action: () => Promise<VisitProductSales>,
    onSold: (() => void) | undefined,
    change: PendingSale | 'used',
  ) => {
    const onFailure = change === 'used' ? setUsedError : setError;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || checking || submitting.current) return;
    submitting.current = true;
    setWriting(true);
    setError('');
    const updateSales = async () => {
      try {
        const sold = checkedSales(await action());
        if (change !== 'used' && 'saleStaffId' in change && !sellerMatches(sold, change))
          throw new Error('Unconfirmed sale seller');
        invalidateSaleStock(salon, false);
        salesCache.set(salon, sold, appointmentId);
        onSold?.();
        return sold;
      } catch (e) {
        const message =
          e instanceof ApiError && e.code === 'OUT_OF_STOCK' ? p.outOfStock : errorText(e, t);
        invalidateSaleStock(salon, true);
        const uncertain =
          !(e instanceof ApiError) || e.status < 400 || e.status === 408 || e.status >= 500;
        const missing =
          change !== 'used' && 'removedId' in change && e instanceof ApiError && e.status === 404;
        if ((uncertain || missing) && change !== 'used') {
          // A reopened card also has to reconcile the sale before enabling sales.
          const pending = pendingSales.get(salon) ?? new Map<string, PendingSale>();
          pending.set(appointmentId, change);
          pendingSales.set(salon, pending);
          if (!signal.aborted) {
            setError(missing ? message || t.error.network : t.error.network);
            setChecking(true);
            setReadAttempt((n) => n + 1);
            setCatalogueAttempt((n) => n + 1);
          }
        } else if (!signal.aborted) {
          onFailure(message || t.error.network);
          // Somebody else took the last piece: show what is really left.
          if (change !== 'used' && 'id' in change) setCatalogueAttempt((n) => n + 1);
        }
        return null;
      }
    };
    try {
      const sold = await salesWrites.track(salon, appointmentId, updateSales());
      if (!sold || signal.aborted) return;
      setSales(sold);
      if (canChange) {
        if (change === 'used') setRefreshingCatalogue(true);
        else {
          setRefreshingCatalogue(false);
          // Keep the list while it reloads, without the pieces just sold. The server has the last
          // word: it refuses a piece that is gone or put aside for a client.
          if ('id' in change)
            setProducts((list) =>
              list.map((x) =>
                x.id === change.id && x.stockQuantity !== null
                  ? { ...x, stockQuantity: x.stockQuantity - (change.count ?? 1) }
                  : x,
              ),
            );
        }
        setCatalogueAttempt((n) => n + 1);
      }
      return sold;
    } finally {
      submitting.current = false;
      if (!signal.aborted) setWriting(false);
    }
  };

  /** Each product is one request; what is not confirmed yet stays chosen. */
  async function addCart(lines: CartLine[]) {
    if (addingCart.current || !sales) return;
    addingCart.current = true;
    setCartBusy(true);
    setError('');
    try {
      if (!props.completed && (await props.prepare?.()) === false) {
        // The reason is written on the screen under the sheet.
        setCartOpen(false);
        return;
      }
      let latest = sales;
      for (const [index, { product, quantity: count }] of lines.entries()) {
        const onSold = () => {
          setCart(({ [product.id]: _, ...rest }) => rest);
          if (index === lines.length - 1) setCartOpen(false);
        };
        const next = await run(
          () => api.addProductSale(salon.orgId, salon.locationId, appointmentId, product.id, count),
          onSold,
          { id: product.id, before: quantity(latest, product.id), count, confirmed: onSold },
        );
        if (!next) return;
        latest = next;
      }
    } finally {
      addingCart.current = false;
      setCartBusy(false);
    }
  }

  const removeSale = (s: VisitProductSales['sales'][number]) => (
    <Button
      kind="link"
      label={p.removeSale}
      a11yLabel={fill(p.removeSaleFor, { name: s.name })}
      disabled={busy && !refreshingCatalogue}
      onPress={() =>
        void run(
          () => api.removeProductSale(salon.orgId, salon.locationId, appointmentId, s.id),
          onRemoved,
          { removedId: s.id },
        )
      }
    />
  );
  const saleCredit = (s: VisitProductSales['sales'][number]) => (
    <SaleCredit
      api={api}
      t={t}
      salon={salon}
      busy={writing || checking}
      credit={s}
      visitStaffId={props.visitStaffId}
      onSelect={(id) =>
        void run(() => changeSaleStaff(api, salon, appointmentId, s.id, id), undefined, {
          saleId: s.id,
          saleStaffId: id,
        })
      }
    />
  );
  const listShown = props.completed && !props.totalOnly;

  const openPicker = () => {
    setUsedError('');
    setPickerOpen(true);
  };

  if (readFailure) {
    return (
      <View style={{ gap: 6 }} testID="visit-products">
        <VisitReadError
          title={p.sold}
          message={errorText(readFailure.cause, t) || t.error.network}
          refresh={t.retry}
          retrying={readFailure.attempt !== readAttempt}
          onRetry={() => setReadAttempt(readAttempt + 1)}
        />
      </View>
    );
  }
  if (!sales) return null;
  if (
    !catalogueFailure &&
    !error &&
    sales.sales.length === 0 &&
    (!canChange || products.length === 0)
  )
    return null;

  return (
    <>
      {canChange && catalogueFailure && !refreshingCatalogue && (
        <View style={{ gap: 6 }}>
          <VisitReadError
            title={p.sold}
            message={errorText(catalogueFailure.cause, t) || t.error.network}
            refresh={t.retry}
            retrying={catalogueFailure.attempt !== catalogueAttempt}
            onRetry={() => setCatalogueAttempt((n) => n + 1)}
          />
        </View>
      )}
      {canChange && products.length > 0 && (usedProducts.length > 0 || !props.hideEmptyUsed) && (
        <Placed testID="visit-used-products" place={props.placeUsedProducts}>
          <UsedProductsRow
            api={api}
            salon={salon}
            words={words}
            products={usedProducts}
            disabled={busy}
            onOpen={openPicker}
          />
          {pickerOpen && (
            <ProductPickerSheet
              locale={props.locale}
              api={api}
              salon={salon}
              t={t}
              products={products}
              usedIds={sales.usedProductIds ?? []}
              editable
              busy={busy}
              error={usedError}
              money={money}
              onClose={() => {
                setPickerOpen(false);
                setUsedError('');
              }}
              onAdd={(ids, removed = []) => {
                const signal = lifetime.current?.signal;
                setUsedError('');
                void run(
                  async () => {
                    let latest = sales;
                    // A failed PUT may already have saved the last checked item.
                    if (checkUsed.current) {
                      latest = await withNetworkTimeout(
                        api.productSales(salon.orgId, salon.locationId, appointmentId),
                      ).then(checkedSales);
                      if (signal?.aborted) return latest;
                      setSales(latest);
                      checkUsed.current = false;
                    }
                    for (const id of [...ids, ...removed]) {
                      if (signal?.aborted) break;
                      const used = ids.includes(id);
                      if (!!latest.usedProductIds?.includes(id) === used) continue;
                      checkUsed.current = true;
                      latest = await api
                        .setUsedProduct(salon.orgId, salon.locationId, appointmentId, id, used)
                        .then(checkedSales);
                      checkUsed.current = false;
                      if (!signal?.aborted) setSales(latest);
                    }
                    return latest;
                  },
                  () => {
                    if (!signal?.aborted) setPickerOpen(false);
                  },
                  'used',
                );
              }}
            />
          )}
          {refreshingCatalogue && catalogueFailure && (
            <>
              <ErrorText>{errorText(catalogueFailure.cause, t) || t.error.network}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                a11yLabel={t.retry + ': ' + words.title}
                disabled={catalogueFailure.attempt !== catalogueAttempt}
                onPress={() => setCatalogueAttempt((n) => n + 1)}
              />
            </>
          )}
          {!pickerOpen && usedError ? <ErrorText>{usedError}</ErrorText> : null}
        </Placed>
      )}
      {props.placeSales && (sales.sales.length > 0 || (canChange && props.maySell)) && (
        <Placed place={props.placeSales}>
          <BillSales
            api={api}
            t={t}
            locale={props.locale}
            salon={salon}
            sales={sales.sales}
            cardId={(id) => products.find((x) => x.id === id)?.catalogProductId ?? null}
            error={listShown || cartOpen ? undefined : error}
            disabled={busy}
            correct={
              canChange && props.maySell
                ? (sale) => (
                    <>
                      {saleCredit(sale)}
                      <View style={{ alignItems: 'flex-start' }}>{removeSale(sale)}</View>
                    </>
                  )
                : undefined
            }
            onSell={
              canChange && props.maySell && products.length > 0
                ? () => {
                    setError('');
                    setCartOpen(true);
                  }
                : undefined
            }
          />
        </Placed>
      )}
      {cartOpen ? (
        <SaleSheet
          api={api}
          t={t}
          locale={props.locale}
          salon={salon}
          products={products}
          cart={cart}
          onCart={setCart}
          onAdded={() => {
            invalidateSaleStock(salon, false);
            setCatalogueAttempt((n) => n + 1);
          }}
          busy={busy}
          error={error}
          onClose={() => {
            setCartOpen(false);
            setCart({});
            setError('');
          }}
          onAdd={(lines) => void addCart(lines)}
        />
      ) : null}
      {listShown && (
        <View style={{ gap: 6 }} testID="visit-products">
          <ProductSalesHeading sales={sales} money={money} labels={p} />
          {sales.sales.map((s) => (
            <View key={s.id}>
              <View style={styles.row}>
                <Text style={styles.name}>
                  {s.quantity > 1 ? `${s.name} × ${s.quantity}` : s.name}
                </Text>
                <Text style={styles.muted}>{money(s.totalGrosze)}</Text>
                {canChange ? removeSale(s) : null}
              </View>
              {saleCredit(s)}
            </View>
          ))}
          {error && !saleStart && !cartOpen ? <ErrorText>{error}</ErrorText> : null}
          {canChange && products.length > 0 ? (
            <Button
              kind="secondary"
              label={saleProductsWords[props.locale].add}
              disabled={busy}
              onPress={() => {
                setError('');
                setSaleStart(sales);
              }}
            />
          ) : null}
          {canChange && saleStart ? (
            <ProductPickerSheet
              locale={props.locale}
              api={api}
              salon={salon}
              t={t}
              products={products}
              busy={busy}
              error={error}
              money={money}
              onClose={() => setSaleStart(null)}
              sale={{
                added: (id) => quantity(sales, id) - quantity(saleStart, id),
                onSell: (id, onSold) =>
                  void run(
                    () => api.addProductSale(salon.orgId, salon.locationId, appointmentId, id),
                    onSold,
                    { id, before: quantity(sales, id), confirmed: onSold },
                  ),
              }}
            />
          ) : null}
        </View>
      )}
    </>
  );
}

// The screen has slots for these rows next to the service. Without a slot they stay here.
function Placed({
  place,
  testID,
  children,
}: {
  place?: (content: ReactNode) => void;
  testID?: string;
  children: ReactNode;
}) {
  const content = (
    <View style={{ gap: 8 }} testID={testID}>
      {children}
    </View>
  );
  useLayoutEffect(() => {
    if (!place) return;
    place(content);
    return () => place(null);
  }, [place, content]);
  return place ? null : content;
}

export function ProductSalesHeading({
  sales,
  money,
  labels,
}: {
  sales: VisitProductSales;
  money: (grosze: number) => string;
  labels: Dictionary['products'];
}) {
  return (
    <Text role="heading" aria-level={3} style={styles.label}>
      {sales.sales.length
        ? fill(labels.soldTotal, { amount: money(sales.totalGrosze) })
        : labels.sold.toUpperCase()}
    </Text>
  );
}

const styles = themedStyles(() => ({
  label: { marginTop: 8, fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 1 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'space-between',
  },
  name: {
    fontSize: 16,
    color: colors.ink,
    flexShrink: 1,
    flexGrow: 1,
    flexBasis: 150,
    minWidth: 0,
  },
  muted: { color: colors.muted, fontSize: 14 },
}));
