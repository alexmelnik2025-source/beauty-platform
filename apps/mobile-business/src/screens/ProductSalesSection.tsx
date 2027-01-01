import { changeSaleStaff } from '../orderSales';
import { SaleCredit } from './OrderSheet';
import { type ReactNode, useLayoutEffect, memo, useMemo, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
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
import { Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { reservations } from './ShippingOrderRow';
import { saleProductsWords } from './saleProductsWords';
import { usedProductsWords } from './usedProductsWords';
import { ProductPickerSheet } from './ProductPickerSheet';
import { UsedProductsRow } from './UsedProductsRow';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';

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
  SellerChange | { removedId: string } | { id: string; before: number; confirmed?: () => void };
const pendingSales = new WeakMap<SalonChoice, Map<string, PendingSale>>();
const salesWrites = new PendingVisitWrites();

export function invalidateSaleStock(salon: SalonChoice, salesChanged: boolean) {
  reservations.open.clear(salon);
  reservations.done.clear(salon);
  inventoryCache.clear(salon);
  catalogueCache.clear(salon);
  if (salesChanged) salesCache.clear(salon);
}

function readCatalogue(api: BusinessApi, salon: SalonChoice) {
  return catalogueCache.read(salon, async () => {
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
  onTotal?: (value: number) => void;
  /** Checkout: the used products are one row with their pictures. */
  compactUsed?: boolean;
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
  const { onTotal, onSales } = props;
  useEffect(() => {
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
  const busy = writing || checking || refreshingCatalogue;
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
      const sold = await salesCache.read(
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
        if (!sold.sales.some((row) => row.id === pending.removedId)) setError('');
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
      setReadFailure({ cause, attempt: readAttempt });
    });
    return () => {
      active = false;
    };
  }, [api, salon, appointmentId, canChange, readAttempt]);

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
          // Keep the list while it reloads, without the piece just sold. The server has the last
          // word: it refuses a piece that is gone or put aside for a client.
          if ('id' in change)
            setProducts((list) =>
              list.map((x) =>
                x.id === change.id && x.stockQuantity !== null
                  ? { ...x, stockQuantity: x.stockQuantity - 1 }
                  : x,
              ),
            );
        }
        setCatalogueAttempt((n) => n + 1);
      }
    } finally {
      submitting.current = false;
      if (!signal.aborted) setWriting(false);
    }
  };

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
        <UsedProductsCard place={props.placeUsedProducts}>
          {props.compactUsed ? (
            <UsedProductsRow
              api={api}
              salon={salon}
              words={words}
              products={usedProducts}
              disabled={busy}
              onOpen={openPicker}
            />
          ) : (
            <>
              <Text role="heading" style={styles.usedTitle}>
                {words.title}
              </Text>
              <Text style={styles.muted}>{words.hint}</Text>
              {usedProducts.map((product) => (
                <View key={product.id} style={styles.row}>
                  <Text style={styles.name}>{product.name}</Text>
                  <Text style={styles.muted}>{fill(t.shop.pieces, { n: '1' })}</Text>
                  <Button
                    kind="link"
                    label="×"
                    a11yLabel={fill(p.removeFor, { name: product.name })}
                    disabled={busy}
                    onPress={() => {
                      setUsedError('');
                      void run(
                        () =>
                          api.setUsedProduct(
                            salon.orgId,
                            salon.locationId,
                            appointmentId,
                            product.id,
                            false,
                          ),
                        undefined,
                        'used',
                      );
                    }}
                  />
                </View>
              ))}
              <Button
                kind="secondary"
                label={usedProducts.length ? words.more : words.mark}
                disabled={busy}
                onPress={openPicker}
              />
            </>
          )}
          {pickerOpen && (
            <ProductPickerSheet
              locale={props.locale}
              api={api}
              salon={salon}
              t={t}
              products={products}
              usedIds={sales.usedProductIds ?? []}
              editable={props.compactUsed}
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
        </UsedProductsCard>
      )}
      {props.completed && !props.totalOnly && (
        <View style={{ gap: 6 }} testID="visit-products">
          <ProductSalesHeading sales={sales} money={money} labels={p} />
          {sales.sales.map((s) => (
            <View key={s.id}>
              <View style={styles.row}>
                <Text style={styles.name}>
                  {s.quantity > 1 ? `${s.name} × ${s.quantity}` : s.name}
                </Text>
                <Text style={styles.muted}>{money(s.totalGrosze)}</Text>
                {canChange ? (
                  <Button
                    kind="link"
                    label={p.removeSale}
                    a11yLabel={fill(p.removeSaleFor, { name: s.name })}
                    disabled={writing || checking}
                    onPress={() =>
                      void run(
                        () =>
                          api.removeProductSale(salon.orgId, salon.locationId, appointmentId, s.id),
                        undefined,
                        { removedId: s.id },
                      )
                    }
                  />
                ) : null}
              </View>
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
            </View>
          ))}
          {error && !saleStart ? <ErrorText>{error}</ErrorText> : null}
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

// The visit has a slot below the service. Checkout keeps the picker inline.
function UsedProductsCard({
  place,
  children,
}: {
  place?: (card: ReactNode) => void;
  children: ReactNode;
}) {
  const content = (
    <View style={{ gap: 8 }} testID="visit-used-products">
      {children}
    </View>
  );
  useLayoutEffect(() => {
    if (!place) return;
    place(<Card>{content}</Card>);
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

const styles = StyleSheet.create({
  usedTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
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
});
