import { simpleShopWords } from './simpleShopWords';
import { currencySign } from '../money';
import { formWords } from './productFormWords';
import { ProductForm } from './ProductForm';
import { FormView, FormCard, FormButton, renderFormScroll } from '../FormScrollView';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { FlatList, Image, StyleSheet, Switch, Text, View } from 'react-native';
import type {
  BusinessApi,
  CatalogProduct,
  Locale,
  Product,
  ProductList,
  StockHistory,
} from '../api';
import { formatPrice, todayIn } from '../day';
import { reportRange } from '../reports';
import { ApiError } from '../api';
import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { errorText } from '../errors';
import { pluralForm } from '../plural';
import { fill, type Dictionary } from '../i18n';
import { shareCsv, shareText } from '../share';
import { isBarcodeTaken, matchesProductSearch, parseBarcode } from '../barcode';
import { needsReorder, orderText, parseDelivery, parseStock, toOrderNames } from '../stock';
import { parseTip as parseAmount, tipInput as amountInput } from '../tip';

export function parseProductPrice(text: string): number | null {
  return text.trim() === '' ? null : parseAmount(text);
}

import { Button, Card, Disclosure, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { csvTools, orderShareTools } from './csvTools';
import { invalidateSaleStock } from './ProductSalesSection';
import { ProductVisibility } from './ProductVisibility';

import { DeliveryCard } from './DeliveryCard';
import { purchaseNet } from './productFormModel';
import { PurchaseVat, purchaseLabel } from './ProductPurchase';
import { StocktakeCard } from './StocktakeCard';
import type { SalonChoice } from './SalonsScreen';

type ProductFilter = 'all' | 'active' | 'low';

export function filterProducts(
  products: Product[] | undefined,
  query: string,
  filter: ProductFilter,
  pinned: (string | null)[],
) {
  if (!products) return [];
  if (filter === 'all' && !query) return products;
  // Keep unfinished edits and confirmations visible when the search changes.
  return products.filter(
    (product) =>
      pinned.includes(product.id) ||
      ((filter === 'all' || (filter === 'active' ? product.active : needsReorder(product))) &&
        (!query || matchesProductSearch(product, query))),
  );
}

/**
 * Task 397: the salon's list of products sold at
 * a visit, as in the cabinet (task 395): add, change the name or price, «Nie sprzedajemy» /
 * «Sprzedajemy», remove (with a question; past sales stay in the reports).
 * Task 431: "W magazynie" — pieces in stock (empty = not counted), as in the cabinet (430).
 * Task 435: "Kończy się przy" — the salon's own number of pieces that is already few; such
 * products say "Kończy się" and are listed in "Do zamówienia", as in the cabinet (434).
 * Task 442: "Wartość magazynu" — what the pieces in stock are worth at the selling prices.
 * Task 441: "Historia" — the product's last stock changes (sale, delivery, by hand), who and when.
 * Task 439: "Dostawa" — how many pieces arrived; the server adds them to the stock.
 * Task 437: "CSV stanu magazynowego" — the list as a file for the supplier (shared on a phone,
 * saved in a browser).
 * Task 458: "Inwentaryzacja" — the numbers counted on the shelf for all products on one card.
 * Task 464: "Dostawca" — whom the salon orders the product from; the stock CSV for one supplier.
 * Task 474: "Wyślij zamówienie" — the products to order as a message for each supplier, with
 * suggested numbers of pieces, through the share sheet (copied in the web preview).
 * Task 477: "Przyjmij dostawę" — the pieces of the whole order at once, as in the cabinet (476).
 * Task 522: "Kod kreskowy" — the code on the package; "Szukaj" finds a product by a piece of its
 * name or its code, as in the cabinet (521).
 */
export function ProductListSection(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  inventory: ProductList | null;
  loadFailed: boolean;
  onProductsChanged: (products: Product[]) => void;
  onReload: () => Promise<void>;
  header: ReactElement;
  expandedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { api, t, salon } = props;
  const p = t.products;
  const { expandedId, onSelect } = props;
  const words = simpleShopWords[props.locale];
  const [showMore, setShowMore] = useState(false);
  // Bring stock tools above search on demand, even in a long virtualized list.
  const [stockFirst, setStockFirst] = useState(false);
  // FlatList adds rows in batches and pushes its footer down each time, so a tap on a stock
  // tool there could be lost. Show the tools below a long list only after its last row.
  const [endRendered, setEndRendered] = useState(false);
  const [filter, setFilter] = useState<ProductFilter>('all');
  const [moreOpen, setMoreOpen] = useState(false);
  const [adding, setAdding] = useFormDraft('products.adding', false);
  const { inventory, onProductsChanged, onReload } = props;
  const products = inventory?.products;
  const vat = inventory ? (inventory.productVatPercent ?? null) : undefined;
  // A fresh inventory can change linked card details. Searches and row remounts reuse its reads.
  const loadCard = useMemo(
    () => createCatalogCardLoader((id) => api.catalogCard(salon.orgId, salon.locationId, id)),
    [api, salon.orgId, salon.locationId, products],
  );

  /** Task 461: pieces sold at the visits of the last 30 days, by product. */
  const sold30 = useMemo(
    () => new Map(inventory?.sold30Days?.map((x) => [x.productId, x.quantity])),
    [inventory?.sold30Days],
  );
  const [editId, setEditId] = useFormDraft<string | null>('products.editId', null);
  const [draft, setDraft] = useFormDraft('products.draft', {
    name: '',
    price: '',
    cost: '',
    costHasVat: false,
    stock: null as string | null,
    low: '',
    supplier: '',
    barcode: '',
  });
  const [askRemove, setAskRemove] = useState<string | null>(null);
  const [history, setHistory] = useState<{
    id: string;
    rows: StockHistory['movements'] | null;
    error?: string;
  } | null>(null);
  const [deliveryId, setDeliveryId] = useFormDraft<string | null>('products.deliveryId', null);
  const [delivery, setDelivery] = useFormDraft('products.delivery', '');
  const [writeOffId, setWriteOffId] = useFormDraft<string | null>('products.writeOffId', null);
  const [writeOff, setWriteOff] = useFormDraft('products.writeOff', { quantity: '', note: '' });
  /** Task 522: "Szukaj" over the list (name or barcode). */
  const [search, setSearch] = useState('');
  const normalized = search.trim().toLocaleLowerCase();
  const [delayed, setDelayed] = useState('');
  useEffect(() => {
    if (!normalized) {
      setDelayed('');
      return;
    }
    const timer = setTimeout(() => setDelayed(normalized), 120);
    return () => clearTimeout(timer);
  }, [normalized]);
  const query = normalized ? delayed : '';
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nameMissing, setNameMissing] = useState(false);
  const [unconfirmed, setUnconfirmed] = useFormDraft<Record<string, Product>>(
    'products.unconfirmed',
    {},
  );
  const verificationRead = useRef<AbortController | null>(null);
  useEffect(() => () => verificationRead.current?.abort(), []);
  const historyRequest = useRef<{ id: string; pending: boolean } | null>(null);
  const [checkError, setCheckError] = useState<{ id: string; message: string } | null>(null);
  const exporting = useRef(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [permissionAttempt, retryPermission] = useState(0);
  const [permissionError, setPermissionError] = useState('');
  const [staffCanExportHistory, setStaffCanExportHistory] = useState(false);
  useEffect(() => {
    setStaffCanExportHistory(false);
    setPermissionError('');
    if (!moreOpen || salon.role !== 'staff') return;
    const read = screenRead(() => retryPermission((n) => n + 1));
    withNetworkTimeout(api.permissions(salon.orgId, read.signal), read.signal).then(
      ({ me }) => {
        if (!read.signal.aborted) setStaffCanExportHistory(me.permissions.viewReports);
      },
      (cause) => {
        if (!read.signal.aborted) setPermissionError(errorText(cause, t) || t.error.network);
      },
    );
    return () => read.abort();
  }, [api, moreOpen, salon.orgId, salon.role, permissionAttempt, t]);
  const [csvKind, setCsvKind] = useState<'stock' | 'history'>('stock');
  const [csvInfo, setCsvInfo] = useState('');
  /** Task 464: "" = the stock CSV of all suppliers. */
  const [csvSupplier, setCsvSupplier] = useState('');
  /** Task 470: the stock CSV with only the products to order. */
  const [csvToOrder, setCsvToOrder] = useState(false);
  /** Task 474: what sending the order said. */
  const [orderInfo, setOrderInfo] = useState('');
  const [stocktake, setStocktake] = useState(false);
  const [stocktakeDone, setStocktakeDone] = useState('');
  /** Task 477: "Przyjmij dostawę" open, and what it said after saving. */
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryDone, setDeliveryDone] = useState('');
  const money = (hundredths: number) => formatPrice(hundredths, salon.currency, props.locale);

  /** Task 461: "Sprzedano w 30 dni: 3 szt. · starczy na ~20 dni" — how fast it sells. */
  const pace = (x: Product): string | null => {
    const n = sold30.get(x.id);
    if (!n) return null;
    const days =
      x.stockQuantity !== null && x.stockQuantity > 0
        ? Math.floor((x.stockQuantity * 30) / n)
        : null;
    return [
      fill(p.sold30, { n: String(n) }),
      days === null
        ? ''
        : fill(pluralForm(props.locale, days) === 'one' ? p.lastsDay : p.lastsDays, {
            days: String(days),
          }),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const closeHistory = () => {
    historyRequest.current = null;
    setHistory(null);
  };

  const list = useRef<FlatList<Product>>(null);
  const listOffset = useRef(0);
  const selected = expandedId ? products?.find((x) => x.id === expandedId) : undefined;
  useEffect(() => {
    if (expandedId && products && !selected) onSelect(null);
  }, [expandedId, products, selected, onSelect]);
  useEffect(() => {
    list.current?.scrollToOffset({ offset: expandedId ? 0 : listOffset.current, animated: false });
    closeHistory();
    setAskRemove(null);
    setShowMore(false);
  }, [expandedId]);

  const readHistory = async (id: string, rows: StockHistory['movements'] | null = null) => {
    if (historyRequest.current?.id === id && historyRequest.current.pending) return;
    const request = { id, pending: true };
    historyRequest.current = request;
    setHistory({ id, rows });
    try {
      const result = await withNetworkTimeout(api.stockHistory(salon.orgId, salon.locationId, id));
      if (historyRequest.current === request) setHistory({ id, rows: result.movements });
    } catch (cause) {
      if (historyRequest.current === request)
        setHistory({ id, rows, error: errorText(cause, t) || t.error.network });
    } finally {
      request.pending = false;
    }
  };

  const refreshHistory = (id: string, removed: boolean) => {
    if (history?.id !== id || historyRequest.current?.id !== id) return;
    closeHistory();
    if (!removed) void readHistory(id, history.rows);
  };

  const run = async (
    product: Product,
    action: () => Promise<unknown>,
    remove = false,
  ): Promise<boolean> => {
    if (submitting.current || unconfirmed[product.id]) return false;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      try {
        await withNetworkTimeout(action());
      } catch (e) {
        if (!(e instanceof ApiError) || e.status >= 500) {
          invalidateSaleStock(salon, false);
          setUnconfirmed((current) => ({ ...current, [product.id]: product }));
        } else {
          setError(isBarcodeTaken(e) ? p.barcodeTaken : errorText(e, t));
        }
        return false;
      }
      invalidateSaleStock(salon, false);
      refreshHistory(product.id, remove);
      // A confirmed write stays confirmed even if the list refresh fails.
      try {
        await onReload();
      } catch (cause) {
        setError(errorText(cause, t) || t.error.network);
      }
      return true;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  // A lost response is never replayed. Only a fresh read can unlock another write.
  const verify = async (before: Product) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    const { id } = before;
    setCheckError(null);
    const read = screenRead(() => void verify(before));
    verificationRead.current = read;
    try {
      const list = await withNetworkTimeout(
        api.products(salon.orgId, salon.locationId, read.signal),
        read.signal,
      );
      if (read.signal.aborted) return;
      const after = list.products.find((item) => item.id === id);
      onProductsChanged(list.products);
      refreshHistory(id, !after);
      if (!after || after.stockQuantity !== before.stockQuantity) {
        if (deliveryId === id) setDeliveryId(null);
        if (writeOffId === id) setWriteOffId(null);
      }
      if (
        !after ||
        after.name !== before.name ||
        after.stockQuantity !== before.stockQuantity ||
        after.priceGrosze !== before.priceGrosze ||
        after.purchasePriceGrosze !== before.purchasePriceGrosze ||
        after.lowStockAt !== before.lowStockAt ||
        after.barcode !== before.barcode ||
        after.supplier !== before.supplier
      ) {
        if (editId === id) setEditId(null);
      }
      if (!after && askRemove === id) setAskRemove(null);
      setUnconfirmed((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    } catch (cause) {
      if (!read.signal.aborted)
        setCheckError({ id, message: errorText(cause, t) || t.error.network });
    } finally {
      verificationRead.current = null;
      read.abort();
      submitting.current = false;
      setBusy(false);
    }
  };

  const verification = (id: string) => {
    const before = unconfirmed[id];
    if (!before) return null;
    // Only the first sentence applies here. The rest concerns new product drafts.
    return (
      <View style={{ gap: 4 }}>
        <ErrorText>
          {formWords[props.locale].unknown.split('. ')[0]}. {t.vouchers.check} ·{' '}
          {t.navigation.inventory}
        </ErrorText>
        {checkError?.id === id ? <ErrorText>{checkError.message}</ErrorText> : null}
        <Button label={t.day.refresh} busy={busy} onPress={() => void verify(before)} />
      </View>
    );
  };

  const downloadCsv = async (kind: 'stock' | 'history') => {
    if (exporting.current) return;
    exporting.current = true;
    setCsvKind(kind);
    setCsvBusy(true);
    setCsvInfo('');
    try {
      let file;
      if (kind === 'history') {
        const { timezone } = await withNetworkTimeout(api.location(salon.orgId, salon.locationId));
        const { from, to } = reportRange('last30', todayIn(timezone));
        file = await withNetworkTimeout(
          api.stockHistoryCsv(salon.orgId, salon.locationId, from, to, props.locale),
        );
      } else {
        file = await withNetworkTimeout(
          api.stockCsv(salon.orgId, salon.locationId, props.locale, csvFor || null, csvToOrder),
        );
      }
      const result = await shareCsv(file, csvTools());
      setCsvInfo(result === 'failed' ? p.stockCsvFailed : '');
    } catch (e) {
      setCsvInfo(errorText(e, t) || t.error.network);
    } finally {
      exporting.current = false;
      setCsvBusy(false);
    }
  };

  const draftPrice = parseProductPrice(draft.price);
  const costLabel =
    formWords[props.locale].purchase + ' · ' + purchaseLabel(props.locale, vat, draft.costHasVat);
  const draftCost = purchaseNet(draft.cost, draft.costHasVat, vat);
  const draftStock = parseStock(draft.stock ?? '');
  const draftLow = parseStock(draft.low);
  const draftBarcode = parseBarcode(draft.barcode);
  const shown = useMemo(
    () => filterProducts(products, query, filter, [editId, askRemove, writeOffId, deliveryId]),
    [products, editId, askRemove, writeOffId, deliveryId, query, filter],
  );
  const shortList = shown.length <= SHORT_LIST;
  const deliveryCount = parseDelivery(delivery);
  const writeOffCount = parseDelivery(writeOff.quantity);
  const { countedSize, stockPieces, stockValue, stockCost, suppliers, toOrder } = useMemo(() => {
    const counted = (products ?? []).filter((x) => x.stockQuantity != null);
    const stockPieces = counted.reduce((n, x) => n + (x.stockQuantity ?? 0), 0);
    const stockValue = counted.every((x) => Number.isFinite(x.priceGrosze))
      ? counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * x.priceGrosze, 0)
      : null;
    // Task 448: at purchase prices — only when every counted product has one.
    const stockCost = counted.every((x) => x.purchasePriceGrosze !== null)
      ? counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * (x.purchasePriceGrosze ?? 0), 0)
      : null;
    /** Task 464: the suppliers written at the products, each once (any letter case), by name. */
    const byName = new Map<string, string>();
    for (const { supplier } of products ?? []) {
      if (typeof supplier === 'string' && supplier) {
        byName.set(supplier.toLocaleLowerCase(), supplier);
      }
    }
    const suppliers = [...byName.values()].sort((a, b) => a.localeCompare(b));
    const toOrder = (products ?? []).filter(needsReorder);
    return { countedSize: counted.length, stockPieces, stockValue, stockCost, suppliers, toOrder };
  }, [products]);
  const csvFor = suppliers.includes(csvSupplier) ? csvSupplier : '';

  const summary = useMemo(() => {
    if (!products) return null;
    const active = products.filter((x) => x.active);
    return {
      hasInactive: active.length < products.length,
      text: fill(
        pluralForm(props.locale, active.length) === 'one' ? t.shop.summaryOne : t.shop.summary,
        {
          shown: String(active.filter((x) => x.inSalonShop).length),
          all: String(active.length),
        },
      ),
    };
  }, [products, t.shop, props.locale]);
  const operations = (
    <View style={styles.operations}>
      {summary && <Text style={styles.summary}>{summary.text}</Text>}
      {products && products.length > 0 && (
        <View style={styles.row}>
          <Button
            expanded={deliveryOpen}
            kind="secondary"
            label={p.delivery}
            onPress={() => {
              setDeliveryOpen(!deliveryOpen);
              setDeliveryDone('');
            }}
          />
          <Button
            kind="secondary"
            label={p.stocktake}
            expanded={stocktake}
            onPress={() => {
              setStocktake(!stocktake);
              setStocktakeDone('');
            }}
          />
          <Button
            kind="secondary"
            label={p.toOrderFilter}
            selected={filter === 'low'}
            onPress={() => setFilter(filter === 'low' ? 'all' : 'low')}
          />
        </View>
      )}
      {stocktakeDone ? (
        <Text style={styles.text} role="status" testID="stocktake-done">
          {stocktakeDone}
        </Text>
      ) : null}
      {deliveryDone ? (
        <Text style={styles.text} role="status" testID="delivery-done">
          {deliveryDone}
        </Text>
      ) : null}
      {deliveryOpen && products && products.length > 0 ? (
        <DeliveryCard
          key={'delivery.' + salon.orgId + '.' + salon.locationId}
          onRefresh={onProductsChanged}
          api={api}
          t={t}
          salon={salon}
          products={products}
          sold30={sold30}
          onSaved={(result) => {
            onProductsChanged(result.list);
            setDeliveryOpen(false);
            closeHistory();
            setDeliveryDone(
              fill(p.deliveryDone, {
                pieces: String(result.pieces),
                products: String(result.products),
              }),
            );
          }}
        />
      ) : null}
      {stocktake && products && products.length > 0 ? (
        <StocktakeCard
          key={'stocktake.' + salon.orgId + '.' + salon.locationId}
          onRefresh={onProductsChanged}
          api={api}
          t={t}
          salon={salon}
          products={products}
          onSaved={(result) => {
            onProductsChanged(result.products);
            setStocktake(false);
            closeHistory();
            setStocktakeDone(
              fill(p.stocktakeDone, {
                changed: String(result.changed),
                missing: String(result.missingPieces),
                extra: String(result.extraPieces),
              }),
            );
          }}
        />
      ) : null}
      {filter === 'low' && toOrder.length > 0 ? (
        <Text style={styles.warn} role="status" testID="products-to-order">
          {fill(p.toOrder, {
            names: toOrderNames(
              toOrder,
              (x) =>
                x.stockQuantity === 0
                  ? p.stockNone
                  : fill(p.stockLeft, { n: String(x.stockQuantity) }),
              p.toOrderNoSupplier,
            ),
          })}
        </Text>
      ) : null}
      {filter === 'low' && toOrder.length > 0 ? (
        <View style={{ gap: 4 }} testID="products-order">
          <Button
            kind="secondary"
            label={p.orderSend}
            onPress={() => {
              setOrderInfo('');
              const message = orderText(toOrder, sold30, {
                title: p.orderTitle,
                noSupplier: p.toOrderNoSupplier,
                pieces: p.orderPieces,
              });
              void shareText({ title: p.orderTitle, message }, orderShareTools()).then((result) => {
                if (result === 'copied') setOrderInfo(p.orderCopied);
                if (result === 'failed') setOrderInfo(p.orderFailed);
              });
            }}
          />
          <Text style={styles.muted}>{p.orderHint}</Text>
          {orderInfo ? (
            <Text style={styles.text} role="status">
              {orderInfo}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Button
        kind="link"
        label={`${t.navigation.more} ${moreOpen ? '▾' : '▸'}`}
        a11yLabel={p.moreStockActions}
        expanded={moreOpen}
        onPress={() => setMoreOpen(!moreOpen)}
      />
      {moreOpen && (
        <View style={styles.controls}>
          {countedSize > 0 ? (
            <Text style={styles.text} testID="products-stock-value">
              {fill(p.stockValue, {
                amount: stockValue === null ? '—' : money(stockValue),
                n: String(stockPieces),
              })}
              {stockCost !== null ? ` ${fill(p.stockCostValue, { amount: money(stockCost) })}` : ''}
            </Text>
          ) : null}

          {products && products.length > 0 ? (
            <View style={{ gap: 4 }}>
              <Button
                kind="secondary"
                label={p.stockCsv}
                disabled={csvBusy}
                onPress={() => downloadCsv('stock')}
              />
              {csvKind === 'stock' && csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
              <Text style={styles.muted}>{p.stockCsvHint}</Text>
              <View style={styles.row} testID="stock-csv-to-order">
                {[false, true].map((only) => (
                  <Button
                    key={String(only)}
                    kind={csvToOrder === only ? 'primary' : 'secondary'}
                    label={only ? p.csvToOrder : p.csvAll}
                    onPress={() => setCsvToOrder(only)}
                  />
                ))}
              </View>
              {suppliers.length > 0 ? (
                <View style={styles.row} testID="stock-csv-supplier">
                  <Text style={styles.muted}>{`${p.supplierCsv}:`}</Text>
                  {['', ...suppliers].map((name) => (
                    <Button
                      key={name || '*'}
                      kind={csvFor === name ? 'primary' : 'secondary'}
                      label={name || p.supplierAll}
                      a11yLabel={`${p.supplierCsv}: ${name || p.supplierAll}`}
                      onPress={() => setCsvSupplier(name)}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
          {(salon.role !== 'staff' || staffCanExportHistory) && (
            <Button
              kind="secondary"
              label={`${t.reports.stockHistoryCsv} · ${t.reports.last30}`}
              disabled={csvBusy}
              onPress={() => downloadCsv('history')}
            />
          )}
          {permissionError ? (
            <View>
              <ErrorText>{permissionError}</ErrorText>
              <Button label={t.retry} onPress={() => retryPermission((n) => n + 1)} />
            </View>
          ) : null}
          {csvKind === 'history' && csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
        </View>
      )}
    </View>
  );
  const header = (
    <View style={styles.header}>
      {props.header}
      <View style={styles.controls}>
        {error && error !== p.barcodeTaken ? <ErrorText>{error}</ErrorText> : null}
        {!selected && (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={p.add}
                style={({ pressed }) => [styles.addButton, pressed && { opacity: 0.7 }]}
                onPress={() => setAdding(true)}
              >
                <Text style={styles.addLabel}>{words.add}</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Button
                  kind="secondary"
                  label={t.navigation.inventory}
                  expanded={stockFirst}
                  onPress={() => setStockFirst(!stockFirst)}
                />
              </View>
            </View>
            {stockFirst && operations}
            {products && products.length === 0 ? (
              <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
                {p.empty}
              </Text>
            ) : null}
            {!products && !error && !props.loadFailed ? (
              <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
                {t.loading}
              </Text>
            ) : null}
            {products && products.length > 0 ? (
              <FormField
                accessibilityLabel={p.search}
                placeholder={words.search}
                placeholderTextColor={colors.placeholder}
                value={search}
                maxLength={80}
                autoCorrect={false}
                onChangeText={setSearch}
                style={styles.input}
                testID="products-search"
              />
            ) : null}
            {summary?.hasInactive ? (
              <View style={styles.row}>
                <Switch
                  trackColor={{ true: colors.accent, false: colors.line }}
                  ios_backgroundColor={colors.line}
                  thumbColor={colors.card}
                  accessibilityLabel={t.navigation.active}
                  value={filter === 'active'}
                  onValueChange={(active) => setFilter(active ? 'active' : 'all')}
                  style={switchTouchTarget}
                />
                <Text style={styles.text}>{t.navigation.active}</Text>
              </View>
            ) : null}
            {products && products.length > 0 && shown.length === 0 ? (
              <Text
                style={styles.muted}
                role="status"
                accessibilityLiveRegion="polite"
                testID="products-search-none"
              >
                {!query && filter === 'low' && !toOrder.length ? p.nothingToOrder : p.searchNone}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </View>
  );

  if (adding)
    return (
      <ProductForm
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        vat={vat}
        onCancel={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          invalidateSaleStock(salon, false);
          void onReload().catch((cause) => setError(errorText(cause, t)));
        }}
      />
    );
  return (
    <FlatList
      renderScrollComponent={renderFormScroll}
      testID="products"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.screen}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={shown.length ? styles.headerSpacing : undefined}
      ItemSeparatorComponent={ProductSeparator}
      // A short list is rendered at once, so its stock tools do not wait for the batches.
      initialNumToRender={shortList ? SHORT_LIST : 8}
      maxToRenderPerBatch={8}
      windowSize={5}
      ref={list}
      scrollEventThrottle={16}
      onScroll={(event) => {
        if (!expandedId) listOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
      }}
      ListFooterComponent={
        !selected && !stockFirst && (shortList || endRendered) ? operations : undefined
      }
      data={selected ? [selected] : shown}
      keyExtractor={selected ? detailKey : productKey}
      renderItem={({ item: x, index }) =>
        editId === x.id ? (
          <FormCard>
            {!selected && index === shown.length - 1 ? (
              <ListEnd onRendered={setEndRendered} />
            ) : null}
            {verification(x.id)}
            <FormField
              error={nameMissing && !draft.name.trim() ? p.nameRequired : undefined}
              accessibilityLabel={p.name}
              value={draft.name}
              maxLength={80}
              onChangeText={(name) => setDraft({ ...draft, name })}
              style={styles.input}
            />
            <FormField
              error={draftPrice === null ? p.priceInvalid : undefined}
              accessibilityLabel={fill(p.priceIn, { currency: currencySign(salon.currency) })}
              keyboardType="decimal-pad"
              value={draft.price}
              onChangeText={(price) => setDraft({ ...draft, price })}
              style={[styles.input, { marginTop: 8 }]}
            />
            {vat ? <Text style={[styles.muted, { marginTop: 8 }]}>{costLabel}</Text> : null}
            <FormField
              error={draftCost === undefined ? p.priceInvalid : undefined}
              accessibilityLabel={
                vat ? costLabel : `${p.costNew} (${currencySign(salon.currency)})`
              }
              placeholder={`${p.costNew} (${currencySign(salon.currency)})`}
              placeholderTextColor={colors.placeholder}
              keyboardType="decimal-pad"
              value={draft.cost}
              onChangeText={(cost) => setDraft({ ...draft, cost })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <PurchaseVat
              locale={props.locale}
              vat={vat}
              cost={draft.cost}
              hasVat={draft.costHasVat}
              money={money}
              onChange={(costHasVat) => setDraft({ ...draft, costHasVat })}
            />
            <FormField
              accessibilityLabel={p.supplierNew}
              placeholder={p.supplierNew}
              placeholderTextColor={colors.placeholder}
              value={draft.supplier}
              maxLength={80}
              onChangeText={(supplier) => setDraft({ ...draft, supplier })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <FormField
              error={
                draftBarcode === undefined
                  ? p.barcodeInvalid
                  : error === p.barcodeTaken
                    ? error
                    : undefined
              }
              accessibilityLabel={p.barcodeNew}
              placeholder={p.barcodeNew}
              placeholderTextColor={colors.placeholder}
              value={draft.barcode}
              maxLength={40}
              autoCapitalize="characters"
              autoCorrect={false}
              onChangeText={(barcode) => setDraft({ ...draft, barcode })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <FormField
              error={draftStock === undefined ? p.stockInvalid : undefined}
              accessibilityLabel={p.stockIn}
              placeholder={p.stockIn}
              placeholderTextColor={colors.placeholder}
              keyboardType="number-pad"
              value={draft.stock ?? String(x.stockQuantity ?? '')}
              onChangeText={(stock) => setDraft({ ...draft, stock })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <FormField
              error={draftLow === undefined ? p.stockInvalid : undefined}
              accessibilityLabel={p.lowIn}
              placeholder={p.lowIn}
              placeholderTextColor={colors.placeholder}
              keyboardType="number-pad"
              value={draft.low}
              onChangeText={(low) => setDraft({ ...draft, low })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <View style={styles.row}>
              <FormButton
                label={p.save}
                busy={busy}
                disabled={
                  !!unconfirmed[x.id] ||
                  draftPrice === null ||
                  draftCost === undefined ||
                  draftStock === undefined ||
                  draftLow === undefined ||
                  draftBarcode === undefined
                }
                onPress={() => {
                  if (!draft.name.trim()) {
                    setNameMissing(true);
                    return;
                  }
                  setNameMissing(false);
                  void run(x, () =>
                    api.updateProduct(salon.orgId, salon.locationId, x.id, {
                      name: draft.name.trim(),
                      priceGrosze: draftPrice ?? x.priceGrosze,
                      purchasePriceGrosze: draftCost ?? null,
                      ...(draft.stock === null ? {} : { stockQuantity: draftStock ?? null }),
                      lowStockAt: draftLow ?? null,
                      supplier: draft.supplier.trim() || null,
                      barcode: draftBarcode ?? null,
                    }),
                  ).then((ok) => ok && setEditId(null));
                }}
              />
              <Button kind="secondary" label={p.cancel} onPress={() => setEditId(null)} />
            </View>
          </FormCard>
        ) : (
          <ProductRow
            onRendered={!selected && index === shown.length - 1 ? setEndRendered : undefined}
            product={x}
            t={t}
            api={api}
            loadCard={loadCard}
            salon={salon}
            onReload={onReload}
            locale={props.locale}
            expanded={expandedId === x.id}
            primary={
              expandedId === x.id &&
              deliveryId !== x.id &&
              writeOffId !== x.id &&
              askRemove !== x.id ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={words.receive}
                      a11yLabel={fill(p.restockFor, { name: x.name })}
                      disabled={busy}
                      onPress={() => {
                        setDelivery('');
                        setAskRemove(null);
                        setWriteOffId(null);
                        setDeliveryId(x.id);
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      kind="secondary"
                      label={p.change}
                      a11yLabel={fill(p.changeFor, { name: x.name })}
                      onPress={() => {
                        setDraft({
                          name: x.name,
                          price: x.priceGrosze === 0 ? '0' : amountInput(x.priceGrosze),
                          cost:
                            x.purchasePriceGrosze === null
                              ? ''
                              : amountInput(x.purchasePriceGrosze) || '0',
                          costHasVat: false,
                          stock: null,
                          low: x.lowStockAt === null ? '' : String(x.lowStockAt),
                          supplier: x.supplier ?? '',
                          barcode: x.barcode ?? '',
                        });
                        setEditId(x.id);
                      }}
                    />
                  </View>
                </View>
              ) : null
            }
            onToggle={onSelect}
            more={expandedId === x.id && showMore}
          >
            {expandedId === x.id ? (
              <>
                {deliveryId === x.id ? (
                  <FormView style={{ gap: 6, marginTop: 6 }}>
                    <FormField
                      error={deliveryCount === undefined ? p.deliveryInvalid : undefined}
                      accessibilityLabel={fill(p.restockFor, { name: x.name })}
                      placeholder={p.restockIn}
                      placeholderTextColor={colors.placeholder}
                      keyboardType="number-pad"
                      value={delivery}
                      onChangeText={setDelivery}
                      style={styles.input}
                    />
                    <View style={styles.row}>
                      <FormButton
                        label={p.restockAdd}
                        busy={busy}
                        disabled={!deliveryCount || !!unconfirmed[x.id]}
                        onPress={() =>
                          void run(x, () =>
                            api.restockProduct(
                              salon.orgId,
                              salon.locationId,
                              x.id,
                              deliveryCount ?? 0,
                            ),
                          ).then((ok) => ok && setDeliveryId(null))
                        }
                      />
                      <Button
                        kind="secondary"
                        label={p.cancel}
                        onPress={() => setDeliveryId(null)}
                      />
                    </View>
                  </FormView>
                ) : writeOffId === x.id ? (
                  // Task 445: "Odpis" — used in the salon, damaged or lost.
                  <FormView style={{ gap: 6, marginTop: 6 }}>
                    <FormField
                      error={writeOffCount === undefined ? p.deliveryInvalid : undefined}
                      accessibilityLabel={fill(p.writeOffFor, { name: x.name })}
                      placeholder={p.writeOffQuantity}
                      placeholderTextColor={colors.placeholder}
                      keyboardType="number-pad"
                      value={writeOff.quantity}
                      onChangeText={(quantity) => setWriteOff({ ...writeOff, quantity })}
                      style={styles.input}
                    />
                    <FormField
                      accessibilityLabel={p.writeOffNote}
                      placeholder={p.writeOffNote}
                      placeholderTextColor={colors.placeholder}
                      maxLength={120}
                      value={writeOff.note}
                      onChangeText={(note) => setWriteOff({ ...writeOff, note })}
                      style={styles.input}
                    />
                    <View style={styles.row}>
                      <FormButton
                        label={p.writeOffAdd}
                        busy={busy}
                        disabled={!writeOffCount || !!unconfirmed[x.id]}
                        onPress={() =>
                          void run(x, () =>
                            api.writeOffProduct(
                              salon.orgId,
                              salon.locationId,
                              x.id,
                              writeOffCount ?? 0,
                              writeOff.note.trim() || undefined,
                            ),
                          ).then((ok) => ok && setWriteOffId(null))
                        }
                      />
                      <Button
                        kind="secondary"
                        label={p.cancel}
                        onPress={() => setWriteOffId(null)}
                      />
                    </View>
                  </FormView>
                ) : askRemove === x.id ? (
                  <View style={{ gap: 6, marginTop: 6 }}>
                    <Text style={styles.text}>{fill(p.removeAsk, { name: x.name })}</Text>
                    <View style={styles.row}>
                      <Button
                        label={p.removeYes}
                        disabled={!!unconfirmed[x.id]}
                        busy={busy}
                        onPress={() =>
                          void run(
                            x,
                            () => api.removeProduct(salon.orgId, salon.locationId, x.id),
                            true,
                          ).then((ok) => ok && setAskRemove(null))
                        }
                      />
                      <Button
                        kind="secondary"
                        label={p.cancel}
                        onPress={() => setAskRemove(null)}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={{ gap: 8 }}>
                    <Card>
                      <ActionRow
                        label={words.history}
                        expanded={history?.id === x.id}
                        a11yLabel={fill(p.historyFor, { name: x.name })}
                        disabled={busy}
                        onPress={() =>
                          history?.id === x.id ? closeHistory() : void readHistory(x.id)
                        }
                      />
                      {x.stockQuantity !== null && x.stockQuantity > 0 ? (
                        <ActionRow
                          label={words.writeOff}
                          a11yLabel={fill(p.writeOffFor, { name: x.name })}
                          disabled={busy}
                          onPress={() => {
                            setWriteOff({ quantity: '', note: '' });
                            setAskRemove(null);
                            setDeliveryId(null);
                            setWriteOffId(x.id);
                          }}
                        />
                      ) : null}
                      <ActionRow
                        label={t.navigation.more}
                        expanded={showMore}
                        onPress={() => setShowMore(!showMore)}
                      />
                    </Card>
                    {showMore && (
                      <View style={{ gap: 6 }}>
                        {x.purchasePriceGrosze === null ? null : (
                          <Text style={styles.muted} testID="product-cost">
                            {`${vat ? p.costNet : p.cost}: ${money(x.purchasePriceGrosze)}`}
                          </Text>
                        )}
                        {!x.supplier ? null : (
                          <Text style={styles.muted} testID="product-supplier">
                            {`${p.supplier}: ${x.supplier}`}
                          </Text>
                        )}
                        {x.barcode === null ? null : (
                          <Text style={styles.muted} testID="product-barcode">
                            {`${p.barcode}: ${x.barcode}`}
                          </Text>
                        )}
                        {x.stockQuantity !== null && x.stockQuantity > 0 ? (
                          <Text style={x.lowStock ? styles.warn : styles.muted}>
                            {fill(p.stockLeft, { n: String(x.stockQuantity) })}
                            {x.lowStock ? ` · ${p.lowBadge}` : ''}
                          </Text>
                        ) : null}
                        {x.lowStockAt !== null && (
                          <Text style={styles.muted}>
                            {p.lowBadge}: {x.lowStockAt}
                          </Text>
                        )}
                        {pace(x) ? (
                          <Text style={styles.muted} testID="product-pace">
                            {pace(x)}
                          </Text>
                        ) : null}
                        <Button
                          kind="secondary"
                          label={x.active ? p.stopSelling : p.startSelling}
                          disabled={busy || !!unconfirmed[x.id]}
                          onPress={() =>
                            void run(x, () =>
                              api.updateProduct(salon.orgId, salon.locationId, x.id, {
                                active: !x.active,
                              }),
                            )
                          }
                        />
                        <Button
                          kind="link"
                          label={p.remove}
                          a11yLabel={fill(p.removeFor, { name: x.name })}
                          onPress={() => setAskRemove(x.id)}
                        />
                      </View>
                    )}
                  </View>
                )}
                {verification(x.id)}
                {showMore && (
                  <Disclosure label="?">
                    {[p.listHint, p.costHint, p.supplierHint, p.barcodeHint, t.shop.pickupOnly].map(
                      (hint) => (
                        <Text key={hint} style={styles.muted}>
                          {hint}
                        </Text>
                      ),
                    )}
                  </Disclosure>
                )}
                {history?.id === x.id ? (
                  <View style={{ gap: 4, marginTop: 8 }} testID="stock-history">
                    <Text style={styles.text}>{fill(p.historyFor, { name: x.name })}</Text>
                    {history.error ? (
                      <View>
                        <ErrorText>{history.error}</ErrorText>
                        <Button
                          label={t.retry}
                          onPress={() => void readHistory(x.id, history.rows)}
                        />
                      </View>
                    ) : null}
                    {history.rows === null ? (
                      history.error ? null : (
                        <Text role="status">{t.loading}</Text>
                      )
                    ) : history.rows.length === 0 ? (
                      <Text style={styles.muted}>{p.historyEmpty}</Text>
                    ) : (
                      history.rows.map((r) => (
                        <Text key={r.id} style={styles.muted}>
                          {`${r.date} ${r.time} · ${p.historyKinds[r.kind]} · ${fill(p.historyRow, {
                            change: r.change > 0 ? `+${r.change}` : String(r.change),
                            after:
                              r.quantityAfter === null
                                ? p.historyNotCounted
                                : String(r.quantityAfter),
                          })}${r.byName ? ` · ${r.byName}` : ''}${r.note ? ` · ${r.note}` : ''}`}
                        </Text>
                      ))
                    )}
                  </View>
                ) : null}
              </>
            ) : null}
          </ProductRow>
        )
      }
    />
  );
}

// FlatList measures separators as part of each cell, including their height in virtual spacers.
function ProductSeparator() {
  return <View style={styles.separator} />;
}

/** Up to this many products are rendered without batches. */
const SHORT_LIST = 40;

/** Reports that the last row of the list has been rendered. */
function ListEnd({ onRendered }: { onRendered: (rendered: boolean) => void }) {
  useEffect(() => onRendered(true), [onRendered]);
  return null;
}

const productKey = (product: Product) => product.id;
// Keep the taller detail view out of the list row measurement cache.
const detailKey = (product: Product) => 'detail-' + product.id;

/** Share both pending and completed reads. A failed card can be requested again. */
export function createCatalogCardLoader(fetchCard: (id: string) => Promise<CatalogProduct>) {
  const reads = new Map<string, Promise<CatalogProduct>>();
  return (id: string) => {
    const cached = reads.get(id);
    if (cached) return cached;
    const read = fetchCard(id).catch((cause: unknown) => {
      reads.delete(id);
      throw cause;
    });
    reads.set(id, read);
    return read;
  };
}

const ProductRow = memo(function ProductRow({
  product,
  t,
  api,
  loadCard,
  salon,
  locale,
  expanded,
  primary,
  more,
  onToggle,
  onReload,
  onRendered,
  children,
}: {
  product: Product;
  t: Dictionary;
  api: BusinessApi;
  loadCard: (id: string) => Promise<CatalogProduct>;
  salon: SalonChoice;
  locale: Locale;
  expanded: boolean;
  primary: ReactNode;
  more: boolean;
  onToggle: (id: string | null) => void;
  onReload: () => Promise<void>;
  /** Set only on the last row of the list. */
  onRendered: ((rendered: boolean) => void) | undefined;
  children: ReactNode;
}) {
  useEffect(() => onRendered?.(true), [onRendered]);
  const id = product.catalogProductId;
  const [result, setResult] = useState<
    { id: string; card: CatalogProduct } | { id: string; error: unknown } | null
  >(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!id) return;
    let current = true;
    loadCard(id).then(
      (card) => {
        if (current) setResult({ id, card });
      },
      (error: unknown) => {
        if (current) setResult({ id, error });
      },
    );
    return () => {
      current = false;
    };
  }, [id, loadCard, attempt]);
  const details = result?.id === id ? result : null;
  const card = details && 'card' in details ? details.card : undefined;
  const p = t.products;
  const price = useMemo(
    () =>
      Number.isFinite(product.priceGrosze)
        ? formatPrice(product.priceGrosze, salon.currency, locale)
        : '—',
    [product.priceGrosze, salon.currency, locale],
  );
  const stock =
    product.stockQuantity == null
      ? p.historyNotCounted
      : product.stockQuantity === 0
        ? p.stockNone
        : fill(t.shop.pieces, { n: String(product.stockQuantity) });
  const status = !product.active ? p.notSold : !product.inSalonShop ? p.hidden : null;
  return (
    <View style={expanded ? styles.detail : styles.listCard}>
      <Pressable
        accessibilityLabel={product.name}
        accessibilityHint={[price, stock, status].filter(Boolean).join(' · ')}
        accessibilityRole="button"
        accessibilityState={{ expanded: expanded }}
        aria-expanded={expanded}
        onPress={() => onToggle(expanded ? null : product.id)}
        style={styles.productRow}
      >
        <ProductPhoto expanded={expanded} photoId={card?.photoId} api={api} />
        <View style={[styles.summaryBody, expanded && styles.detailBody]}>
          <View style={expanded ? undefined : styles.productName}>
            <Text style={styles.name}>{product.name}</Text>
            {status && <Text style={styles.muted}>{status}</Text>}
          </View>
          <View style={expanded ? styles.detailAmounts : styles.productAmounts}>
            <Text style={styles.name}>{price}</Text>
            <Text style={product.stockQuantity === 0 ? styles.warn : styles.muted}>{stock}</Text>
          </View>
        </View>
      </Pressable>
      {primary}
      {expanded && product.active ? (
        <ProductVisibility
          locale={locale}
          more={more}
          catalogReady={!id || !!card}
          product={product}
          api={api}
          salon={salon}
          t={t}
          card={card}
          onReload={onReload}
        >
          {children}
          {id &&
            !card &&
            (details && 'error' in details ? (
              <View>
                <ErrorText>{errorText(details.error, t)}</ErrorText>
                <Button
                  kind="secondary"
                  label={t.day.refresh}
                  onPress={() => {
                    setResult(null);
                    retry((value) => value + 1);
                  }}
                />
              </View>
            ) : (
              <Text style={styles.muted} role="status">
                {t.loading}
              </Text>
            ))}
        </ProductVisibility>
      ) : (
        children
      )}
    </View>
  );
});

function ActionRow({
  label,
  a11yLabel,
  expanded,
  disabled,
  onPress,
}: {
  label: string;
  a11yLabel?: string;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityState={{ expanded, disabled }}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={onPress}
      style={styles.action}
    >
      <Text style={[styles.name, { flex: 1 }]}>{label}</Text>
      <Text aria-hidden style={styles.muted}>
        {expanded ? '⌄' : '›'}
      </Text>
    </Pressable>
  );
}

function ProductPhoto({
  expanded,
  photoId,
  api,
}: {
  expanded: boolean;
  photoId: CatalogProduct['photoId'] | undefined;
  api: BusinessApi;
}) {
  return photoId ? (
    <Image
      accessible={false}
      source={{ uri: api.absoluteUrl(`/v1/public/photos/${encodeURIComponent(photoId)}`) }}
      style={[styles.photo, expanded && styles.large]}
    />
  ) : (
    <View aria-hidden style={[styles.photo, expanded && styles.large, styles.placeholder]}>
      <Text style={styles.muted}>▣</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, flexGrow: 1, backgroundColor: colors.background },
  listCard: { padding: 12, borderRadius: 16, backgroundColor: colors.card },
  detail: { gap: 14 },
  detailBody: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  detailAmounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  large: { width: 76, height: 76, borderRadius: 14 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  addButton: {
    flex: 1,
    backgroundColor: colors.ink,
    minHeight: 48,
    borderRadius: 28,
    paddingHorizontal: 18,
    paddingVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addLabel: { color: colors.card, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  operations: {
    marginVertical: 8,
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  summary: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  headerSpacing: { paddingBottom: 8 },
  separator: { height: 8 },
  header: { gap: 12 },
  controls: { gap: 8 },
  invalid: { borderColor: colors.danger },
  productRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  summaryBody: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  productAmounts: { maxWidth: '100%', flexShrink: 1, alignItems: 'flex-end' },
  productName: { flexGrow: 1, flexShrink: 1, flexBasis: 90, minWidth: 0 },
  photo: { width: 50, height: 50, borderRadius: 10, backgroundColor: colors.soft },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  warn: { color: colors.danger, fontSize: 14 },
  input: {
    backgroundColor: colors.card,
    minHeight: 44,
    minWidth: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
});
