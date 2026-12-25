import { changeSaleStaff } from '../orderSales';
import { SaleCredit } from './OrderSheet';
import { type ReactNode, useLayoutEffect, memo, useMemo, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ProductList,
  type VisitProductSales,
} from '../api';
import { parseBarcode } from '../barcode';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { hasSaleStock, visitSaleProducts, visitStockLabel, type VisitSaleProduct } from '../stock';
import { Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { reservations } from './ShippingOrderRow';
import { usedProductsWords } from './usedProductsWords';
import { ProductPickerSheet } from './ProductPickerSheet';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';

function quantity(sales: VisitProductSales, productId: string) {
  return sales.sales.reduce(
    (sum, row) => sum + (row.productId === productId ? row.quantity : 0),
    0,
  );
}

export const inventoryCache = new SalonReadCache<ProductList>();
const catalogueCache = new SalonReadCache<VisitSaleProduct[]>();
const salesCache = new SalonReadCache<VisitProductSales>();
type PendingSale = { id: string; before: number; confirmed?: () => void };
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

/**
 * Task 396: "Produkty" in the card of a visit that took place — the same as in the cabinet
 * (task 395): a tap on a product of the salon's list notes one sold, «Usuń» removes a
 * mistake. Not part of the visit price, loyalty points or discounts.
 * Task 524: "Kod kreskowy" — a code typed (or from a scanner) adds one piece of the product with
 * that code, as in the cabinet; shown when some product of the salon has a code.
 */
export const ProductSalesSection = memo(function ProductSalesSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  appointmentId: string;
  canChange: boolean;
  completed: boolean;
  visitStaffId?: string;
  placeUsedProducts?: (card: ReactNode) => void;
  onTotal?: (value: number) => void;
}) {
  const { api, t, salon, appointmentId, canChange } = props;
  const p = t.products;
  const words = usedProductsWords[props.locale];
  const [codeError, setCodeError] = useState('');
  const [products, setProducts] = useState<VisitSaleProduct[]>([]);
  const [sales, setSales] = useState<VisitProductSales | null>(null);
  const { onTotal } = props;
  useEffect(() => {
    if (sales) onTotal?.(sales.totalGrosze);
  }, [sales, onTotal]);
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
        () => withNetworkTimeout(api.productSales(salon.orgId, salon.locationId, appointmentId)),
        appointmentId,
      );
      if (!active) return;
      const pending = pendingSales.get(salon)?.get(appointmentId);
      if (pending && quantity(sold, pending.id) > pending.before) {
        pending.confirmed?.();
        setError('');
      }
      pendingSales.get(salon)?.delete(appointmentId);
      setChecking(false);
      setSales(sold);
      setReadFailure(null);
    }
    void load().catch((cause: unknown) => {
      if (active) setReadFailure({ cause, attempt: readAttempt });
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
    onSold?: () => void,
    kind: 'sale' | 'barcode' | 'used' = 'sale',
    saleId?: string,
  ) => {
    const onFailure = kind === 'used' ? setUsedError : kind === 'barcode' ? setCodeError : setError;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || checking || submitting.current) return;
    submitting.current = true;
    setWriting(true);
    setCodeError('');
    setError('');
    const updateSales = async () => {
      try {
        const sold = await action();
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
        if (uncertain && saleId && sales) {
          // A reopened card also has to reconcile the barcode draft before enabling sales.
          const pending = pendingSales.get(salon) ?? new Map<string, PendingSale>();
          pending.set(appointmentId, {
            id: saleId,
            before: quantity(sales, saleId),
            confirmed: onSold,
          });
          pendingSales.set(salon, pending);
          if (!signal.aborted) {
            setError(t.error.network);
            setChecking(true);
            setReadAttempt((n) => n + 1);
            setCatalogueAttempt((n) => n + 1);
          }
        } else if (!signal.aborted) onFailure(message || t.error.network);
        return null;
      }
    };
    try {
      const sold = await salesWrites.track(salon, appointmentId, updateSales());
      if (!sold || signal.aborted) return;
      setSales(sold);
      if (canChange) {
        if (kind === 'used') setRefreshingCatalogue(true);
        else {
          setRefreshingCatalogue(false);
          setProducts([]);
        }
        setCatalogueAttempt((n) => n + 1);
      }
    } finally {
      submitting.current = false;
      if (!signal.aborted) setWriting(false);
    }
  };

  const withCodes = products.some((x) => x.barcode !== null);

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
      {canChange && products.length > 0 && (
        <UsedProductsCard place={props.placeUsedProducts}>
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
            onPress={() => {
              setUsedError('');
              setPickerOpen(true);
            }}
          />
          {pickerOpen && (
            <ProductPickerSheet
              locale={props.locale}
              api={api}
              salon={salon}
              t={t}
              products={products}
              usedIds={sales.usedProductIds ?? []}
              busy={busy}
              error={usedError}
              money={money}
              onClose={() => {
                setPickerOpen(false);
                setUsedError('');
              }}
              onAdd={(ids) => {
                const signal = lifetime.current?.signal;
                setUsedError('');
                void run(
                  async () => {
                    let latest = sales;
                    // A failed PUT may already have saved the last checked item.
                    if (checkUsed.current) {
                      latest = await withNetworkTimeout(
                        api.productSales(salon.orgId, salon.locationId, appointmentId),
                      );
                      if (signal?.aborted) return latest;
                      setSales(latest);
                      checkUsed.current = false;
                    }
                    for (const id of ids) {
                      if (signal?.aborted) break;
                      if (latest.usedProductIds?.includes(id)) continue;
                      checkUsed.current = true;
                      latest = await api.setUsedProduct(
                        salon.orgId,
                        salon.locationId,
                        appointmentId,
                        id,
                        true,
                      );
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
      {props.completed && (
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
                      void run(() =>
                        api.removeProductSale(salon.orgId, salon.locationId, appointmentId, s.id),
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
                  void run(() => changeSaleStaff(api, salon, appointmentId, s.id, id))
                }
              />
            </View>
          ))}
          {canChange && withCodes ? (
            <BarcodeForm
              appointmentId={appointmentId}
              products={products}
              p={p}
              busy={busy}
              codeError={codeError}
              setCodeError={setCodeError}
              clearError={() => setError('')}
              onSell={(id, onSold) =>
                void run(
                  () => api.addProductSale(salon.orgId, salon.locationId, appointmentId, id),
                  onSold,
                  'barcode',
                  id,
                )
              }
            />
          ) : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
          {canChange && products.length > 0 ? (
            <View style={styles.chips}>
              {products.map((x) => {
                const stock = visitStockLabel(x, p);
                const suffix = stock ? ` · ${stock}` : '';
                return (
                  <Button
                    key={x.id}
                    kind="secondary"
                    label={`+ ${x.name} · ${money(x.priceGrosze)}${suffix}`}
                    a11yLabel={
                      fill(p.addSaleFor, { name: x.name }) + (x.reserved > 0 ? suffix : '')
                    }
                    disabled={busy || !hasSaleStock(x.stockQuantity, x.reserved)}
                    onPress={() =>
                      void run(
                        () =>
                          api.addProductSale(salon.orgId, salon.locationId, appointmentId, x.id),
                        undefined,
                        'sale',
                        x.id,
                      )
                    }
                  />
                );
              })}
            </View>
          ) : null}
          <Text style={styles.muted}>{p.soldHint}</Text>
        </View>
      )}
    </>
  );
});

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

function BarcodeForm({
  appointmentId,
  products,
  p,
  busy,
  codeError,
  setCodeError,
  clearError,
  onSell,
}: {
  appointmentId: string;
  products: VisitSaleProduct[];
  p: Dictionary['products'];
  busy: boolean;
  codeError: string;
  setCodeError: (error: string) => void;
  clearError: () => void;
  onSell: (id: string, onSold: () => void) => void;
}) {
  const [code, setCode] = useFormDraft(`visitProductSales.${appointmentId}.barcode`, '');
  const wanted = parseBarcode(code);
  const codeHint = wanted === undefined ? p.barcodeInvalid : codeError;
  /** Task 524: one piece of the product with this code, or "no such product". */
  const sellByCode = () => {
    if (busy || !wanted) return;
    const found = products.find((x) => x.barcode === wanted);
    if (!found || !hasSaleStock(found.stockQuantity, found.reserved)) {
      clearError();
      setCodeError(found ? p.outOfStock : fill(p.codeUnknown, { code: wanted }));
      return;
    }
    onSell(found.id, () => setCode((current) => (current === code ? '' : current)));
  };
  return (
    <View style={styles.codeRow}>
      <View style={styles.codeField}>
        <Text style={styles.muted}>{p.saleByCode}</Text>
        <TextInput
          accessibilityLabel={p.saleByCode}
          accessibilityHint={codeHint || undefined}
          value={code}
          maxLength={40}
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!busy}
          aria-invalid={Boolean(codeHint)}
          aria-describedby={codeHint ? 'visit-barcode-error' : undefined}
          onChangeText={(value) => {
            setCode(value);
            setCodeError('');
          }}
          onSubmitEditing={sellByCode}
          style={[styles.input, !!codeHint && { borderColor: colors.danger }]}
          testID="visit-products-code"
        />
        {codeHint ? (
          <Text role="alert" nativeID="visit-barcode-error" style={styles.fieldError}>
            ! {codeHint}
          </Text>
        ) : null}
      </View>
      <Button
        kind="secondary"
        label={p.addByCode}
        disabled={busy || !wanted}
        onPress={sellByCode}
      />
    </View>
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  codeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  codeField: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0, maxWidth: '100%', gap: 4 },
  fieldError: { color: colors.danger, fontSize: 15 },
  input: {
    minHeight: 44,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
});
