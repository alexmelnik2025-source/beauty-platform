import { memo, useMemo, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type VisitProductSales } from '../api';
import { parseBarcode } from '../barcode';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { hasSaleStock, visitSaleProducts, visitStockLabel, type VisitSaleProduct } from '../stock';
import { Button, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { ProductPickerSheet } from './ProductPickerSheet';
import { PendingVisitWrites, VisitReadError } from './VisitCouponsSection';

const catalogueCache = new SalonReadCache<VisitSaleProduct[]>();
const salesCache = new SalonReadCache<VisitProductSales>();
const salesWrites = new PendingVisitWrites();

export function invalidateSaleStock(salon: SalonChoice, salesChanged: boolean) {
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
  onTotal?: (value: number) => void;
}) {
  const { api, t, salon, appointmentId, canChange } = props;
  const p = t.products;
  const [codeError, setCodeError] = useState('');
  const [products, setProducts] = useState<VisitSaleProduct[]>([]);
  const [sales, setSales] = useState<VisitProductSales | null>(null);
  const { onTotal } = props;
  useEffect(() => {
    if (sales) onTotal?.(sales.totalGrosze);
  }, [sales, onTotal]);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readFailure, setReadFailure] = useState<{ cause: unknown; attempt: number } | null>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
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
      const [list, sold] = await Promise.all([
        canChange ? readCatalogue(api, salon) : [],
        salesCache.read(
          salon,
          () => withNetworkTimeout(api.productSales(salon.orgId, salon.locationId, appointmentId)),
          appointmentId,
        ),
      ]);
      if (!active) return;
      setProducts(list);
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

  const run = async (
    action: () => Promise<VisitProductSales>,
    onSold?: () => void,
    onFailure: (message: string) => void = setError,
  ) => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setCodeError('');
    setError('');
    const updateSales = async () => {
      try {
        const sold = await action();
        catalogueCache.clear(salon);
        salesCache.set(salon, sold, appointmentId);
        onSold?.();
        return sold;
      } catch (e) {
        const message =
          e instanceof ApiError && e.code === 'OUT_OF_STOCK' ? p.outOfStock : errorText(e, t);
        invalidateSaleStock(salon, true);
        if (!signal.aborted) onFailure(message);
        return null;
      }
    };
    try {
      const sold = await salesWrites.track(salon, appointmentId, updateSales());
      if (!sold || signal.aborted) return;
      setSales(sold);
      if (canChange) {
        const list = await readCatalogue(api, salon);
        if (!signal.aborted) setProducts(list);
      }
    } catch (cause) {
      if (!signal.aborted) setReadFailure({ cause, attempt: readAttempt });
    } finally {
      submitting.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  const withCodes = products.some((x) => x.barcode !== null);

  if (readFailure) {
    return (
      <View style={{ gap: 6 }} testID="visit-products">
        <VisitReadError
          title={p.sold}
          message={errorText(readFailure.cause, t)}
          refresh={t.retry}
          retrying={readFailure.attempt !== readAttempt}
          onRetry={() => setReadAttempt(readAttempt + 1)}
        />
      </View>
    );
  }
  if (!sales) return null;
  if (sales.sales.length === 0 && (!canChange || products.length === 0)) return null;

  return (
    <>
      {canChange && (
        <View style={{ gap: 6 }} testID="visit-used-products">
          <Text role="heading" style={styles.label}>
            {p.usedDuringService}
          </Text>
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
                    setUsedError,
                  );
                }}
              />
            </View>
          ))}
          <Button
            kind="secondary"
            label={p.openUsedPicker}
            disabled={busy}
            onPress={() => {
              setUsedError('');
              setPickerOpen(true);
            }}
          />
          {pickerOpen && (
            <ProductPickerSheet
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
                    for (const id of ids) {
                      latest = await api.setUsedProduct(
                        salon.orgId,
                        salon.locationId,
                        appointmentId,
                        id,
                        true,
                      );
                      if (!signal?.aborted) setSales(latest);
                    }
                    return latest;
                  },
                  () => {
                    if (!signal?.aborted) setPickerOpen(false);
                  },
                  setUsedError,
                );
              }}
            />
          )}
          {!pickerOpen && usedError ? <ErrorText>{usedError}</ErrorText> : null}
        </View>
      )}
      {props.completed && (
        <View style={{ gap: 6 }} testID="visit-products">
          <ProductSalesHeading sales={sales} money={money} labels={p} />
          {sales.sales.map((s) => (
            <View key={s.id} style={styles.row}>
              <Text style={styles.name}>
                {s.quantity > 1 ? `${s.name} × ${s.quantity}` : s.name}
              </Text>
              <Text style={styles.muted}>{money(s.totalGrosze)}</Text>
              {canChange ? (
                <Button
                  kind="link"
                  label={p.removeSale}
                  a11yLabel={fill(p.removeSaleFor, { name: s.name })}
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      api.removeProductSale(salon.orgId, salon.locationId, appointmentId, s.id),
                    )
                  }
                />
              ) : null}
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
                  setCodeError,
                )
              }
            />
          ) : null}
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
                      void run(() =>
                        api.addProductSale(salon.orgId, salon.locationId, appointmentId, x.id),
                      )
                    }
                  />
                );
              })}
            </View>
          ) : null}
          <Text style={styles.muted}>{p.soldHint}</Text>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </View>
      )}
    </>
  );
});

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
