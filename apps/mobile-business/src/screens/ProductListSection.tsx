import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  BackHandler,
  FlatList,
  Image,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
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
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { shareCsv, shareText } from '../share';
import { isBarcodeTaken, matchesProductSearch, parseBarcode } from '../barcode';
import { needsReorder, orderText, parseDelivery, parseStock, toOrderNames } from '../stock';
import { parseTip as parseAmount, tipInput as amountInput } from '../tip';

export function parseProductPrice(text: string): number | null {
  return text.trim() === '' ? null : parseAmount(text);
}

/** Task 448: "" → null (not written), "20,50" → 2050; anything else → undefined (wrong). */
function parseCost(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  return parseAmount(text) ?? undefined;
}
import { Button, Card, Disclosure, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { csvTools, orderShareTools } from './csvTools';
import { canSeeBase } from '../baseStatus';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import { invalidateSaleStock } from './ProductSalesSection';
import { ProductVisibility } from './ProductVisibility';
import { productVisibilityLabel } from './productVisibilityLabel';
import { DeliveryCard } from './DeliveryCard';
import { StocktakeCard } from './StocktakeCard';
import type { SalonChoice } from './SalonsScreen';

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
}) {
  const { api, t, salon } = props;
  const p = t.products;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'low'>('all');
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adding, setAdding] = useFormDraft('products.adding', false);
  const [addOptions, setAddOptions] = useFormDraft('products.addOptions', false);
  const [showOnline, setShowOnline] = useFormDraft('products.showOnline', false);
  const { inventory, onProductsChanged, onReload } = props;
  const products = inventory?.products;
  // A fresh inventory can change linked card details. Searches and row remounts reuse its reads.
  const loadCard = useMemo(
    () => createCatalogCardLoader((id) => api.catalogCard(salon.orgId, salon.locationId, id)),
    [api, salon.orgId, salon.locationId, products],
  );

  /** Task 461: pieces sold at the visits of the last 30 days, by product. */
  const sold30 = useMemo(
    () => new Map(inventory?.sold30Days.map((x) => [x.productId, x.quantity])),
    [inventory?.sold30Days],
  );
  const [editId, setEditId] = useFormDraft<string | null>('products.editId', null);
  const [draft, setDraft] = useFormDraft('products.draft', {
    name: '',
    price: '',
    cost: '',
    stock: null as string | null,
    low: '',
    supplier: '',
    barcode: '',
  });
  const [askRemove, setAskRemove] = useState<string | null>(null);
  const [history, setHistory] = useState<{
    id: string;
    rows: StockHistory['movements'];
  } | null>(null);
  const [deliveryId, setDeliveryId] = useFormDraft<string | null>('products.deliveryId', null);
  const [delivery, setDelivery] = useFormDraft('products.delivery', '');
  const [writeOffId, setWriteOffId] = useFormDraft<string | null>('products.writeOffId', null);
  const [writeOff, setWriteOff] = useFormDraft('products.writeOff', { quantity: '', note: '' });
  const [fresh, setFresh] = useFormDraft('products.fresh', {
    name: '',
    price: '',
    cost: '',
    stock: '',
    low: '',
    supplier: '',
    barcode: '',
  });
  /** Task 522: "Szukaj" over the list (name or barcode). */
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [freshPriceTouched, setFreshPriceTouched] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [staffCanExportHistory, setStaffCanExportHistory] = useState(false);
  useEffect(() => {
    if (!moreOpen || salon.role !== 'staff') return;
    let current = true;
    api.permissions(salon.orgId).then(
      ({ me }) => {
        if (current) setStaffCanExportHistory(me.permissions.viewReports);
      },
      () => {
        if (current) setStaffCanExportHistory(false);
      },
    );
    return () => {
      current = false;
    };
  }, [api, moreOpen, salon.orgId, salon.role]);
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
      days === null ? '' : fill(p.lastsDays, { days: String(days) }),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      invalidateSaleStock(salon, false);
      // MyShopScreen offers a read-only retry if the refresh after this write fails.
      await onReload();
      if (history) {
        // The open history shows the change too (gone with a removed product).
        const res = await api
          .stockHistory(salon.orgId, salon.locationId, history.id)
          .catch(() => null);
        setHistory(res ? { id: history.id, rows: res.movements } : null);
      }
      return true;
    } catch (e) {
      setError(isBarcodeTaken(e) ? p.barcodeTaken : errorText(e, t));
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const downloadCsv = async (kind: 'stock' | 'history') => {
    if (csvBusy) return;
    setCsvBusy(true);
    setCsvInfo('');
    try {
      let file;
      if (kind === 'history') {
        const { timezone } = await api.location(salon.orgId, salon.locationId);
        const { from, to } = reportRange('last30', todayIn(timezone));
        file = await api.stockHistoryCsv(salon.orgId, salon.locationId, from, to, props.locale);
      } else {
        file = await api.stockCsv(
          salon.orgId,
          salon.locationId,
          props.locale,
          csvFor || null,
          csvToOrder,
        );
      }
      const result = await shareCsv(file, csvTools());
      setCsvInfo(result === 'failed' ? p.stockCsvFailed : '');
    } catch (e) {
      setCsvInfo(errorText(e, t));
    } finally {
      setCsvBusy(false);
    }
  };

  const draftPrice = parseProductPrice(draft.price);
  const freshPrice = parseProductPrice(fresh.price);
  const draftCost = parseCost(draft.cost);
  const freshCost = parseCost(fresh.cost);
  const draftStock = parseStock(draft.stock ?? '');
  const freshStock = parseStock(fresh.stock);
  const draftLow = parseStock(draft.low);
  const freshLow = parseStock(fresh.low);
  const draftBarcode = parseBarcode(draft.barcode);
  const freshBarcode = parseBarcode(fresh.barcode);
  const shown = useMemo(() => {
    if (!products) return [];
    if (filter === 'all' && !query) return products;
    return products.filter(
      (x) =>
        x.id === writeOffId ||
        x.id === deliveryId ||
        x.id === editId ||
        x.id === askRemove ||
        (matchesProductSearch(x, query) &&
          (filter === 'all' || (filter === 'active' ? x.active : needsReorder(x)))),
    );
  }, [products, editId, askRemove, writeOffId, deliveryId, query, filter]);
  const toggleHistory = async (id: string) => {
    if (history?.id === id) {
      setHistory(null);
      return;
    }
    setError('');
    try {
      const res = await api.stockHistory(salon.orgId, salon.locationId, id);
      setHistory({ id, rows: res.movements });
    } catch (e) {
      setError(errorText(e, t));
    }
  };

  const deliveryCount = parseDelivery(delivery);
  const writeOffCount = parseDelivery(writeOff.quantity);
  const { countedSize, stockPieces, stockValue, stockCost, suppliers, toOrder } = useMemo(() => {
    const counted = (products ?? []).filter((x) => x.stockQuantity !== null);
    const stockPieces = counted.reduce((n, x) => n + (x.stockQuantity ?? 0), 0);
    const stockValue = counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * x.priceGrosze, 0);
    // Task 448: at purchase prices — only when every counted product has one.
    const stockCost = counted.every((x) => x.purchasePriceGrosze !== null)
      ? counted.reduce((sum, x) => sum + (x.stockQuantity ?? 0) * (x.purchasePriceGrosze ?? 0), 0)
      : null;
    /** Task 464: the suppliers written at the products, each once (any letter case), by name. */
    const suppliers = [
      ...new Map(
        (products ?? [])
          .filter((x) => x.supplier !== null)
          .map((x) => [x.supplier!.toLocaleLowerCase(), x.supplier!]),
      ).values(),
    ].sort((a, b) => a.localeCompare(b));
    const toOrder = (products ?? []).filter(needsReorder);
    return { countedSize: counted.length, stockPieces, stockValue, stockCost, suppliers, toOrder };
  }, [products]);
  const csvFor = suppliers.includes(csvSupplier) ? csvSupplier : '';

  useEffect(() => {
    if (!settingsOpen) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      setSettingsOpen(false);
      return true;
    });
    return () => listener.remove();
  }, [settingsOpen]);
  const summary = useMemo(() => {
    if (!products) return null;
    const active = products.filter((x) => x.active);
    return fill(t.shop.summary, {
      shown: String(active.filter((x) => x.inSalonShop).length),
      all: String(active.length),
    });
  }, [products, t.shop.summary]);
  if (settingsOpen)
    return (
      <ShopSettingsScreen
        api={api}
        t={t}
        salon={salon}
        canEdit
        onBack={() => setSettingsOpen(false)}
        onSynced={onReload}
      />
    );
  const header = (
    <View style={styles.header}>
      {props.header}
      <View style={styles.controls}>
        {error && error !== p.barcodeTaken ? <ErrorText>{error}</ErrorText> : null}
        {!adding ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={p.add}
            style={({ pressed }) => [styles.addButton, pressed && { opacity: 0.7 }]}
            onPress={() => {
              setNameMissing(false);
              setFreshPriceTouched(false);
              setAdding(true);
            }}
          >
            <Text style={styles.addLabel}>{p.add}</Text>
          </Pressable>
        ) : (
          <Card>
            <FormField
              error={nameMissing && !fresh.name.trim() ? p.nameRequired : undefined}
              accessibilityLabel={p.newName}
              placeholder={p.newName}
              placeholderTextColor={colors.placeholder}
              value={fresh.name}
              maxLength={80}
              onChangeText={(name) => setFresh({ ...fresh, name })}
              style={styles.input}
            />
            <FormField
              error={
                freshPrice === null && (freshPriceTouched || fresh.price !== '')
                  ? p.priceInvalid
                  : undefined
              }
              accessibilityLabel={fill(p.priceIn, { currency: salon.currency })}
              placeholder={fill(p.priceIn, { currency: salon.currency })}
              placeholderTextColor={colors.placeholder}
              keyboardType="decimal-pad"
              value={fresh.price}
              onChangeText={(price) => {
                setFreshPriceTouched(true);
                setFresh({ ...fresh, price });
              }}
              style={styles.input}
            />
            <FormField
              error={freshStock === undefined ? p.stockInvalid : undefined}
              accessibilityLabel={p.stockIn}
              placeholder={p.stockIn}
              placeholderTextColor={colors.placeholder}
              keyboardType="number-pad"
              value={fresh.stock}
              onChangeText={(stock) => setFresh({ ...fresh, stock })}
              style={[styles.input, freshStock === undefined && styles.invalid]}
            />
            <Button
              kind="link"
              label={`${t.navigation.more} ${addOptions ? '▾' : '▸'}`}
              expanded={addOptions}
              onPress={() => setAddOptions(!addOptions)}
            />
            {addOptions ? (
              <View style={{ gap: 8 }}>
                <FormField
                  error={freshCost === undefined ? p.priceInvalid : undefined}
                  accessibilityLabel={`${p.costNew} (${salon.currency})`}
                  placeholder={`${p.costNew} (${salon.currency})`}
                  placeholderTextColor={colors.placeholder}
                  keyboardType="decimal-pad"
                  value={fresh.cost}
                  onChangeText={(cost) => setFresh({ ...fresh, cost })}
                  style={styles.input}
                />
                <TextInput
                  accessibilityLabel={p.supplierNew}
                  placeholder={p.supplierNew}
                  placeholderTextColor={colors.placeholder}
                  value={fresh.supplier}
                  maxLength={80}
                  onChangeText={(supplier) => setFresh({ ...fresh, supplier })}
                  style={styles.input}
                />
                <FormField
                  error={
                    freshBarcode === undefined
                      ? p.barcodeInvalid
                      : error === p.barcodeTaken
                        ? error
                        : undefined
                  }
                  accessibilityLabel={p.barcodeNew}
                  placeholder={p.barcodeNew}
                  placeholderTextColor={colors.placeholder}
                  value={fresh.barcode}
                  maxLength={40}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  onChangeText={(barcode) => setFresh({ ...fresh, barcode })}
                  style={styles.input}
                />
                <FormField
                  error={freshLow === undefined ? p.stockInvalid : undefined}
                  accessibilityLabel={p.lowIn}
                  placeholder={p.lowIn}
                  placeholderTextColor={colors.placeholder}
                  keyboardType="number-pad"
                  value={fresh.low}
                  onChangeText={(low) => setFresh({ ...fresh, low })}
                  style={styles.input}
                />
                <View style={styles.top}>
                  <Text style={styles.name}>{t.shop.showInSalon}</Text>
                  <Switch
                    style={switchTouchTarget}
                    accessibilityLabel={t.shop.showInSalon}
                    value={showOnline}
                    onValueChange={setShowOnline}
                  />
                </View>
              </View>
            ) : null}
            <View style={styles.row}>
              <Button
                label={p.save}
                busy={busy}
                disabled={
                  freshPrice === null ||
                  freshCost === undefined ||
                  freshStock === undefined ||
                  freshLow === undefined ||
                  freshBarcode === undefined
                }
                onPress={() => {
                  if (!fresh.name.trim()) {
                    setNameMissing(true);
                    return;
                  }
                  setNameMissing(false);
                  void run(() =>
                    api.addProduct(
                      salon.orgId,
                      salon.locationId,
                      fresh.name.trim(),
                      freshPrice ?? 0,
                      freshStock ?? null,
                      freshLow ?? null,
                      freshCost ?? null,
                      fresh.supplier.trim() || null,
                      freshBarcode ?? null,
                      showOnline,
                    ),
                  ).then((ok) => {
                    if (ok) {
                      setFresh({
                        name: '',
                        price: '',
                        cost: '',
                        stock: '',
                        low: '',
                        supplier: '',
                        barcode: '',
                      });
                      setShowOnline(false);
                      setAddOptions(false);
                      setAdding(false);
                    }
                  });
                }}
              />
              <Button
                kind="secondary"
                label={p.cancel}
                disabled={busy}
                onPress={() => setAdding(false)}
              />
            </View>
          </Card>
        )}
        <View style={styles.operations}>
          {summary && <Text style={styles.summary}>{summary}</Text>}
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
              api={api}
              t={t}
              salon={salon}
              products={products}
              sold30={sold30}
              onSaved={(result) => {
                onProductsChanged(result.list);
                setDeliveryOpen(false);
                setHistory(null);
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
              api={api}
              t={t}
              salon={salon}
              products={products}
              onSaved={(result) => {
                onProductsChanged(result.products);
                setStocktake(false);
                setHistory(null);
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
                  void shareText({ title: p.orderTitle, message }, orderShareTools()).then(
                    (result) => {
                      if (result === 'copied') setOrderInfo(p.orderCopied);
                      if (result === 'failed') setOrderInfo(p.orderFailed);
                    },
                  );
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
                  {fill(p.stockValue, { amount: money(stockValue), n: String(stockPieces) })}
                  {stockCost !== null
                    ? ` ${fill(p.stockCostValue, { amount: money(stockCost) })}`
                    : ''}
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
              {csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
              {canSeeBase(salon.role) && (
                <Button
                  kind="link"
                  label={p.importSettings}
                  onPress={() => setSettingsOpen(true)}
                />
              )}
            </View>
          )}
        </View>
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
          <TextInput
            accessibilityLabel={p.search}
            placeholder={p.search}
            placeholderTextColor={colors.placeholder}
            value={search}
            maxLength={80}
            autoCorrect={false}
            onChangeText={setSearch}
            style={styles.input}
            testID="products-search"
          />
        ) : null}
        {products && products.length > 0 ? (
          <View style={styles.row}>
            {(['all', 'active'] as const).map((value) => (
              <Button
                key={value}
                kind="secondary"
                compact
                selected={filter === value}
                label={t.navigation[value]}
                onPress={() => setFilter(value)}
              />
            ))}
          </View>
        ) : null}
        {products && products.length > 0 && shown.length === 0 ? (
          <Text
            style={styles.muted}
            role="status"
            accessibilityLiveRegion="polite"
            testID="products-search-none"
          >
            {filter === 'low' && !toOrder.length ? p.nothingToOrder : p.searchNone}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <FlatList
      testID="products"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.screen}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={shown.length ? styles.headerSpacing : undefined}
      ItemSeparatorComponent={ProductSeparator}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={5}
      data={shown}
      keyExtractor={productKey}
      renderItem={({ item: x }) =>
        editId === x.id ? (
          <Card>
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
              accessibilityLabel={fill(p.priceIn, { currency: salon.currency })}
              keyboardType="decimal-pad"
              value={draft.price}
              onChangeText={(price) => setDraft({ ...draft, price })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <FormField
              error={draftCost === undefined ? p.priceInvalid : undefined}
              accessibilityLabel={`${p.costNew} (${salon.currency})`}
              placeholder={`${p.costNew} (${salon.currency})`}
              placeholderTextColor={colors.placeholder}
              keyboardType="decimal-pad"
              value={draft.cost}
              onChangeText={(cost) => setDraft({ ...draft, cost })}
              style={[styles.input, { marginTop: 8 }]}
            />
            <TextInput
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
              <Button
                label={p.save}
                busy={busy}
                disabled={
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
                  void run(() =>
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
          </Card>
        ) : (
          <ProductRow
            product={x}
            t={t}
            api={api}
            loadCard={loadCard}
            salon={salon}
            onReload={onReload}
            locale={props.locale}
            expanded={expandedId === x.id}
            onToggle={setExpandedId}
          >
            {expandedId === x.id ? (
              <>
                {x.purchasePriceGrosze === null ? null : (
                  <Text style={styles.muted} testID="product-cost">
                    {`${p.cost}: ${money(x.purchasePriceGrosze)}`}
                  </Text>
                )}
                {x.supplier === null ? null : (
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
                {deliveryId === x.id ? (
                  <View style={{ gap: 6, marginTop: 6 }}>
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
                      <Button
                        label={p.restockAdd}
                        busy={busy}
                        disabled={!deliveryCount}
                        onPress={() =>
                          void run(() =>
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
                  </View>
                ) : writeOffId === x.id ? (
                  // Task 445: "Odpis" — used in the salon, damaged or lost.
                  <View style={{ gap: 6, marginTop: 6 }}>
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
                    <TextInput
                      accessibilityLabel={p.writeOffNote}
                      placeholder={p.writeOffNote}
                      placeholderTextColor={colors.placeholder}
                      maxLength={120}
                      value={writeOff.note}
                      onChangeText={(note) => setWriteOff({ ...writeOff, note })}
                      style={styles.input}
                    />
                    <View style={styles.row}>
                      <Button
                        label={p.writeOffAdd}
                        busy={busy}
                        disabled={!writeOffCount}
                        onPress={() =>
                          void run(() =>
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
                  </View>
                ) : askRemove === x.id ? (
                  <View style={{ gap: 6, marginTop: 6 }}>
                    <Text style={styles.text}>{fill(p.removeAsk, { name: x.name })}</Text>
                    <View style={styles.row}>
                      <Button
                        label={p.removeYes}
                        busy={busy}
                        onPress={() =>
                          void run(() =>
                            api.removeProduct(salon.orgId, salon.locationId, x.id),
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
                  <View style={styles.row}>
                    <Button
                      kind="secondary"
                      label={p.history}
                      a11yLabel={fill(p.historyFor, { name: x.name })}
                      onPress={() => void toggleHistory(x.id)}
                    />
                    <Button
                      kind="secondary"
                      label={p.restock}
                      a11yLabel={fill(p.restockFor, { name: x.name })}
                      disabled={busy}
                      onPress={() => {
                        setDelivery('');
                        setAskRemove(null);
                        setWriteOffId(null);
                        setDeliveryId(x.id);
                      }}
                    />
                    {x.stockQuantity !== null && x.stockQuantity > 0 ? (
                      <Button
                        kind="secondary"
                        label={p.writeOff}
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
                    <Button
                      kind="secondary"
                      label={p.change}
                      a11yLabel={fill(p.changeFor, { name: x.name })}
                      onPress={() => {
                        setDraft({
                          name: x.name,
                          price: amountInput(x.priceGrosze) || '0',
                          cost:
                            x.purchasePriceGrosze === null
                              ? ''
                              : amountInput(x.purchasePriceGrosze) || '0',
                          stock: null,
                          low: x.lowStockAt === null ? '' : String(x.lowStockAt),
                          supplier: x.supplier ?? '',
                          barcode: x.barcode ?? '',
                        });
                        setEditId(x.id);
                      }}
                    />
                    <Button
                      kind="secondary"
                      label={x.active ? p.stopSelling : p.startSelling}
                      disabled={busy}
                      onPress={() =>
                        void run(() =>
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
                <Disclosure label={t.navigation.more}>
                  {[p.listHint, p.costHint, p.supplierHint, p.barcodeHint, t.shop.pickupOnly].map(
                    (hint) => (
                      <Text key={hint} style={styles.muted}>
                        {hint}
                      </Text>
                    ),
                  )}
                </Disclosure>
                {history?.id === x.id ? (
                  <View style={{ gap: 4, marginTop: 8 }} testID="stock-history">
                    <Text style={styles.text}>{fill(p.historyFor, { name: x.name })}</Text>
                    {history.rows.length === 0 ? (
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

const productKey = (product: Product) => product.id;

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
  onToggle,
  onReload,
  children,
}: {
  product: Product;
  t: Dictionary;
  api: BusinessApi;
  loadCard: (id: string) => Promise<CatalogProduct>;
  salon: SalonChoice;
  locale: Locale;
  expanded: boolean;
  onToggle: (id: string | null) => void;
  onReload: () => Promise<void>;
  children: ReactNode;
}) {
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
  return (
    <Card>
      <Pressable
        accessibilityLabel={product.name}
        accessibilityRole="button"
        accessibilityState={{ expanded: expanded }}
        aria-expanded={expanded}
        onPress={() => onToggle(expanded ? null : product.id)}
        style={styles.productRow}
      >
        <ProductPhoto photoId={card?.photoId} api={api} />
        <ProductSummary product={product} t={t} currency={salon.currency} locale={locale} />
        <Text aria-hidden style={styles.muted}>
          {expanded ? '▾' : '›'}
        </Text>
      </Pressable>
      {children}
      {expanded &&
        product.active &&
        (!id || card ? (
          <ProductVisibility
            product={product}
            api={api}
            salon={salon}
            t={t}
            card={card}
            onReload={onReload}
          />
        ) : details && 'error' in details ? (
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
    </Card>
  );
});

const ProductSummary = memo(function ProductSummary({
  product,
  t,
  currency,
  locale,
}: {
  product: Product;
  t: Dictionary;
  currency: string;
  locale: Locale;
}) {
  const p = t.products;
  return (
    <>
      <View style={styles.productName}>
        <Text style={styles.name}>{product.name}</Text>
        <Text style={styles.muted}>{product.active ? t.navigation.active : p.notSold}</Text>
        <Text style={styles.muted}>{productVisibilityLabel(product, p)}</Text>
      </View>
      <View style={styles.productAmounts}>
        <Text style={styles.name}>{formatPrice(product.priceGrosze, currency, locale)}</Text>
        <Text style={product.lowStock || product.stockQuantity === 0 ? styles.warn : styles.muted}>
          {product.stockQuantity === null
            ? p.historyNotCounted
            : product.stockQuantity === 0
              ? p.stockNone
              : [
                  fill(t.shop.pieces, { n: String(product.stockQuantity) }),
                  product.lowStock ? p.lowBadge : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
        </Text>
      </View>
    </>
  );
});

function ProductPhoto({
  photoId,
  api,
}: {
  photoId: CatalogProduct['photoId'] | undefined;
  api: BusinessApi;
}) {
  return photoId ? (
    <Image
      accessible={false}
      source={{ uri: api.absoluteUrl(`/v1/public/photos/${encodeURIComponent(photoId)}`) }}
      style={styles.photo}
    />
  ) : (
    <View aria-hidden style={[styles.photo, styles.placeholder]}>
      <Text style={styles.muted}>▣</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, flexGrow: 1, backgroundColor: colors.background },
  addButton: {
    backgroundColor: colors.ink,
    minHeight: 48,
    borderRadius: 28,
    paddingHorizontal: 18,
    paddingVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addLabel: { color: colors.card, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  operations: { gap: 8, padding: 14, borderRadius: 16, backgroundColor: colors.card },
  summary: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  headerSpacing: { paddingBottom: 8 },
  separator: { height: 8 },
  header: { gap: 12 },
  controls: { gap: 8 },
  invalid: { borderColor: colors.danger },
  productRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  productAmounts: { maxWidth: '40%', alignItems: 'flex-end' },
  productName: { flex: 1, minWidth: 0 },
  photo: { width: 42, height: 50, borderRadius: 10, backgroundColor: colors.soft },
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
