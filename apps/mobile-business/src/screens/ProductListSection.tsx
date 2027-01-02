import { countWords } from '../../../shared/countWords';
import { simpleShopWords } from './simpleShopWords';
import { currencySign } from '../money';
import { formWords } from './productFormWords';
import { DeliveryPrices } from './DeliveryDetails';
import { InternalUseForm, type InternalUseDraft } from './InternalUseForm';
import { ProductForm } from './ProductForm';
import { ProductScanner } from './ProductScanner';
import { RecentMoves, StockMoveLine } from './StockMoves';
import { StockGroup, stockNumbers, StockRow, StockTiles } from './StockParts';
import { stockWorkWords } from './stockWorkWords';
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
import { FlatList, Image, Switch, Text, View } from 'react-native';
import type {
  BusinessApi,
  CatalogProduct,
  Locale,
  Product,
  ProductList,
  StockHistory,
} from '../api';
import { visitMoney } from '../checkout';
import { formatPrice } from '../day';
import { splitVolume } from '../productVolume';
import { ApiError } from '../api';
import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import { errorText } from '../errors';
import { pluralForm } from '../plural';
import { fill, type Dictionary } from '../i18n';
import { isBarcodeTaken, matchesProductSearch, parseBarcode } from '../barcode';
import { byCode } from '../scan';
import { forOrder, needsReorder, newStockKey, parseDelivery, parseStock } from '../stock';
import { parseTip as parseAmount, tipInput as amountInput } from '../tip';

export function parseProductPrice(text: string): number | null {
  return text.trim() === '' ? null : parseAmount(text);
}

import { Button, Disclosure, colors, ErrorText, Pressable, switchTouchTarget } from '../ui';
import { invalidateSaleStock } from './ProductSalesSection';
import { ProductVisibility } from './ProductVisibility';

import { purchaseNet } from './productFormModel';
import { PurchaseVat, purchaseLabel } from './ProductPurchase';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type ProductFilter = 'all' | 'active' | 'low';

export function filterProducts(
  products: Product[] | undefined,
  query: string,
  filter: ProductFilter,
  pinned: (string | null)[],
  held?: ReadonlyMap<string, number>,
) {
  if (!products) return [];
  if (filter === 'all' && !query) return products;
  // Keep unfinished edits and confirmations visible when the search changes.
  return products.filter(
    (product) =>
      pinned.includes(product.id) ||
      ((filter === 'all' ||
        (filter === 'active'
          ? product.active
          : needsReorder(held ? forOrder(product, held) : product))) &&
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
  timeZone?: string;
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
  const work = stockWorkWords[props.locale];
  const countText = countWords[props.locale];
  const [showMore, setShowMore] = useState(false);
  const [filter, setFilter] = useState<ProductFilter>('all');
  const [adding, setAdding] = useFormDraft('products.adding', false);
  const { inventory, onProductsChanged, onReload } = props;
  const products = inventory?.products;
  const held = useMemo(
    () => new Map(inventory?.reserved?.map((row) => [row.productId, row.quantity])),
    [inventory?.reserved],
  );
  const vat = inventory ? (inventory.productVatPercent ?? null) : undefined;
  const cards = useMemo<CardReads>(() => new Map(), [api, salon.orgId, salon.locationId]);
  // A fresh inventory can change linked card details: the open product reads its card again at
  // once, the others after a minute. Searches and row remounts reuse the reads.
  const loadCard = useMemo(() => {
    const open = products?.find((x) => x.id === expandedId)?.catalogProductId;
    for (const [id, { at }] of cards)
      if (id === open || Date.now() - at >= CARD_MS) cards.delete(id);
    return createCatalogCardLoader(
      (id) => api.catalogCard(salon.orgId, salon.locationId, id),
      cards,
    );
  }, [cards, products]);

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
  const [useId, setUseId] = useFormDraft<string | null>('products.internalUseId', null);
  const [use, setUse] = useFormDraft<InternalUseDraft>('products.internalUse', {
    quantity: 1,
    staffId: null,
  });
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
  const stockKeys = useRef(new Map<string, { signature: string; key: string }>());
  function stockKey(id: string, change: number, note?: string) {
    const signature = JSON.stringify([salon.orgId, salon.locationId, change, note]);
    const previous = stockKeys.current.get(id);
    if (previous?.signature === signature) return previous.key;
    const key = newStockKey();
    stockKeys.current.set(id, { signature, key });
    return key;
  }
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

  const added = () => {
    invalidateSaleStock(salon, false);
    void onReload().catch((cause) => setError(errorText(cause, t)));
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
      stockKeys.current.delete(product.id);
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
        stockKeys.current.delete(id);
        if (deliveryId === id) setDeliveryId(null);
        if (writeOffId === id) setWriteOffId(null);
        if (useId === id) setUseId(null);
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

  const draftPrice = parseProductPrice(draft.price);
  const costLabel =
    formWords[props.locale].purchase + ' · ' + purchaseLabel(props.locale, vat, draft.costHasVat);
  const draftCost = purchaseNet(draft.cost, draft.costHasVat, vat);
  // Null means the number was not touched: a sale made meanwhile must not be overwritten.
  const edited = editId ? products?.find((x) => x.id === editId) : undefined;
  const piecesText = draft.stock ?? String(edited?.stockQuantity ?? '');
  const draftPieces = parseStock(piecesText);
  const steppedStock = (by: 1 | -1) => parseStock(String(Math.max(0, (draftPieces ?? 0) + by)));
  const stepStock = (by: 1 | -1) => {
    const next = steppedStock(by);
    if (next !== undefined) setDraft({ ...draft, stock: String(next) });
  };
  const draftLow = parseStock(draft.low);
  const draftBarcode = parseBarcode(draft.barcode);
  const shown = useMemo(
    () =>
      filterProducts(
        products,
        query,
        filter,
        [editId, askRemove, writeOffId, deliveryId, useId],
        held,
      ),
    [products, editId, askRemove, writeOffId, deliveryId, useId, query, filter, held],
  );
  const startEdit = (x: Product) => {
    setDraft({
      name: x.name,
      price: x.priceGrosze === 0 ? '0' : amountInput(x.priceGrosze),
      cost: x.purchasePriceGrosze === null ? '' : amountInput(x.purchasePriceGrosze) || '0',
      costHasVat: false,
      stock: null,
      low: x.lowStockAt === null ? '' : String(x.lowStockAt),
      supplier: x.supplier ?? '',
      barcode: x.barcode ?? '',
    });
    setEditId(x.id);
  };
  const undoUse = (x: Product, id: string) =>
    void run(x, () => api.cancelInternalUse(salon.orgId, salon.locationId, id));
  const deliveryCount = parseDelivery(delivery);
  const writeOffCount = parseDelivery(writeOff.quantity);
  const hasInactive = useMemo(() => !!products?.some((x) => !x.active), [products]);
  const header = (
    <View style={styles.header}>
      {props.header}
      <View style={styles.controls}>
        {error && error !== p.barcodeTaken ? <ErrorText>{error}</ErrorText> : null}
        {!selected && (
          <>
            <View style={styles.heading}>
              <Text role="heading" aria-level={2} style={styles.title}>
                {t.navigation.products}
              </Text>
              <Button
                kind="secondary"
                compact
                label={words.add}
                a11yLabel={p.add}
                onPress={() => setAdding(true)}
              />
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
            {products && products.length > 0 ? (
              <ProductScanner
                single
                t={t}
                locale={props.locale}
                onScan={(code) => {
                  const found = byCode(products, code);
                  if (!found) return 'unknown';
                  onSelect(found.id);
                  return 'close';
                }}
                add={{ api, salon, vat, onSaved: added }}
              />
            ) : null}
            {hasInactive ? (
              <View style={styles.row}>
                <Switch
                  trackColor={{ true: colors.accent, false: colors.line }}
                  ios_backgroundColor={colors.line}
                  thumbColor={filter === 'active' ? colors.onAccent : colors.knob}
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
                {p.searchNone}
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
          added();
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
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={5}
      ref={list}
      scrollEventThrottle={16}
      onScroll={(event) => {
        if (!expandedId) listOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
      }}
      data={selected ? [selected] : shown}
      keyExtractor={selected ? detailKey : productKey}
      renderItem={({ item: x }) =>
        editId === x.id ? (
          <View style={{ gap: 12 }}>
            <EditedProduct product={x} api={api} loadCard={loadCard} />
            <FormCard>
              <Text role="heading" aria-level={2} style={styles.title}>
                {p.change}
              </Text>
              {verification(x.id)}
              <Labelled label={words.pieces}>
                <View style={styles.stepper}>
                  <StepButton
                    label={words.fewer}
                    sign="−"
                    disabled={!draftPieces}
                    onPress={() => stepStock(-1)}
                  />
                  <FormField
                    error={draftPieces === undefined ? p.stockInvalid : undefined}
                    accessibilityLabel={p.stockIn}
                    keyboardType="number-pad"
                    value={piecesText}
                    onChangeText={(stock) => setDraft({ ...draft, stock })}
                    containerStyle={{ flex: 1 }}
                    style={[styles.input, styles.pieces]}
                  />
                  <StepButton
                    label={words.moreStock}
                    sign="+"
                    disabled={draftPieces === undefined || steppedStock(1) === undefined}
                    onPress={() => stepStock(1)}
                  />
                </View>
              </Labelled>
              <Labelled label={words.price + ' (' + currencySign(salon.currency) + ')'}>
                <FormField
                  error={draftPrice === null ? p.priceInvalid : undefined}
                  accessibilityLabel={fill(p.priceIn, { currency: currencySign(salon.currency) })}
                  keyboardType="decimal-pad"
                  value={draft.price}
                  onChangeText={(price) => setDraft({ ...draft, price })}
                  style={styles.input}
                />
              </Labelled>
              <Labelled label={words.name}>
                <FormField
                  error={nameMissing && !draft.name.trim() ? p.nameRequired : undefined}
                  accessibilityLabel={p.name}
                  value={draft.name}
                  maxLength={80}
                  onChangeText={(name) => setDraft({ ...draft, name })}
                  style={styles.input}
                />
              </Labelled>
              <Labelled label={words.barcode}>
                <FormField
                  error={
                    draftBarcode === undefined
                      ? p.barcodeInvalid
                      : error === p.barcodeTaken
                        ? error
                        : undefined
                  }
                  accessibilityLabel={p.barcodeNew}
                  placeholder="—"
                  placeholderTextColor={colors.placeholder}
                  value={draft.barcode}
                  maxLength={40}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  onChangeText={(barcode) => setDraft({ ...draft, barcode })}
                  style={styles.input}
                />
              </Labelled>
              <Labelled label={vat ? costLabel : `${words.cost} (${currencySign(salon.currency)})`}>
                <FormField
                  error={draftCost === undefined ? p.priceInvalid : undefined}
                  accessibilityLabel={
                    vat ? costLabel : `${p.costNew} (${currencySign(salon.currency)})`
                  }
                  placeholder="—"
                  placeholderTextColor={colors.placeholder}
                  keyboardType="decimal-pad"
                  value={draft.cost}
                  onChangeText={(cost) => setDraft({ ...draft, cost })}
                  style={styles.input}
                />
              </Labelled>
              <PurchaseVat
                locale={props.locale}
                vat={vat}
                cost={draft.cost}
                hasVat={draft.costHasVat}
                money={money}
                onChange={(costHasVat) => setDraft({ ...draft, costHasVat })}
              />
              <Labelled label={words.supplier}>
                <FormField
                  accessibilityLabel={p.supplierNew}
                  placeholder="—"
                  placeholderTextColor={colors.placeholder}
                  value={draft.supplier}
                  maxLength={80}
                  onChangeText={(supplier) => setDraft({ ...draft, supplier })}
                  style={styles.input}
                />
              </Labelled>
              <Labelled label={words.low}>
                <FormField
                  error={draftLow === undefined ? p.stockInvalid : undefined}
                  accessibilityLabel={p.lowIn}
                  placeholder="—"
                  placeholderTextColor={colors.placeholder}
                  keyboardType="number-pad"
                  value={draft.low}
                  onChangeText={(low) => setDraft({ ...draft, low })}
                  style={styles.input}
                />
              </Labelled>
              <FormButton
                label={p.save}
                busy={busy}
                disabled={
                  !!unconfirmed[x.id] ||
                  draftPrice === null ||
                  draftCost === undefined ||
                  draftPieces === undefined ||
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
                      ...(draft.stock === null ? {} : { stockQuantity: draftPieces ?? null }),
                      lowStockAt: draftLow ?? null,
                      supplier: draft.supplier.trim() || null,
                      barcode: draftBarcode ?? null,
                    }),
                  ).then((ok) => ok && setEditId(null));
                }}
              />
              <Button kind="link" label={p.cancel} onPress={() => setEditId(null)} />
            </FormCard>
          </View>
        ) : useId === x.id && expandedId === x.id ? (
          <View style={{ gap: 12 }}>
            <EditedProduct product={x} api={api} loadCard={loadCard} />
            {verification(x.id)}
            <InternalUseForm
              api={api}
              t={t}
              locale={props.locale}
              salon={salon}
              timeZone={props.timeZone}
              product={x}
              numbers={stockNumbers(inventory, x.id)}
              money={money}
              draft={use}
              busy={busy}
              locked={!!unconfirmed[x.id]}
              onChange={setUse}
              onCancel={() => setUseId(null)}
              onSave={(quantity) =>
                void run(x, () =>
                  api.internalUse(
                    salon.orgId,
                    salon.locationId,
                    x.id,
                    { quantity, staffId: use.staffId },
                    stockKey(x.id, -quantity, `work:${use.staffId}`),
                  ),
                ).then((ok) => ok && setUseId(null))
              }
            />
          </View>
        ) : (
          <ProductRow
            product={x}
            t={t}
            api={api}
            loadCard={loadCard}
            salon={salon}
            closed={inventory?.clientShop === false}
            onReload={onReload}
            locale={props.locale}
            expanded={expandedId === x.id}
            primary={
              expandedId === x.id &&
              deliveryId !== x.id &&
              writeOffId !== x.id &&
              askRemove !== x.id ? (
                <View style={{ gap: 14 }}>
                  <StockTiles numbers={stockNumbers(inventory, x.id)} locale={props.locale} />
                  <View style={styles.actions}>
                    <View style={styles.actionButton}>
                      <Button
                        label={words.receive}
                        a11yLabel={fill(p.restockFor, { name: x.name })}
                        disabled={busy}
                        onPress={() => {
                          setDelivery('');
                          setDeliveryId(x.id);
                        }}
                      />
                    </View>
                    {x.stockQuantity !== null && x.stockQuantity > 0 ? (
                      <>
                        <View style={styles.actionButton}>
                          <Button
                            kind="secondary"
                            label={work.give}
                            a11yLabel={`${work.give} — ${x.name}`}
                            disabled={busy || !stockNumbers(inventory, x.id).toSell}
                            onPress={() => {
                              setUse({ quantity: 1, staffId: null });
                              setUseId(x.id);
                            }}
                          />
                        </View>
                        <View style={styles.actionButton}>
                          <Button
                            kind="secondary"
                            label={words.writeOff}
                            a11yLabel={fill(p.writeOffFor, { name: x.name })}
                            disabled={busy}
                            onPress={() => {
                              setWriteOff({ quantity: '', note: '' });
                              setWriteOffId(x.id);
                            }}
                          />
                        </View>
                      </>
                    ) : null}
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
                              stockKey(x.id, deliveryCount ?? 0),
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
                    <ProductScanner
                      t={t}
                      locale={props.locale}
                      disabled={busy}
                      onScan={(code) => {
                        const found = byCode(products ?? [], code);
                        if (!found) return 'unknown';
                        if (found.id !== x.id)
                          return {
                            text: fill(countText.other, { name: found.name }),
                            problem: true,
                          };
                        const count = (writeOffCount ?? 0) + 1;
                        setWriteOff((current) => ({ ...current, quantity: String(count) }));
                        return { text: `${x.name}: ${count}` };
                      }}
                      add={{ api, salon, vat, onSaved: added }}
                    />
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
                              stockKey(x.id, -(writeOffCount ?? 0), writeOff.note.trim()),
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
                    <StockGroup>
                      <StockRow
                        testID="product-cost"
                        label={vat ? p.costNet : p.cost}
                        value={x.purchasePriceGrosze === null ? '—' : money(x.purchasePriceGrosze)}
                        disabled={busy}
                        onPress={() => startEdit(x)}
                      />
                      <StockRow
                        testID="product-low-at"
                        label={words.low}
                        value={
                          x.lowStockAt === null
                            ? '—'
                            : fill(t.shop.pieces, { n: String(x.lowStockAt) })
                        }
                        disabled={busy}
                        onPress={() => startEdit(x)}
                      />
                      <StockRow
                        testID="product-supplier"
                        label={p.supplier}
                        value={x.supplier || '—'}
                        disabled={busy}
                        onPress={() => startEdit(x)}
                      />
                      <StockRow
                        last
                        label={p.change}
                        a11yLabel={fill(p.changeFor, { name: x.name })}
                        disabled={busy}
                        onPress={() => startEdit(x)}
                      />
                    </StockGroup>
                    <DeliveryPrices
                      key={`${x.id}.${x.purchasePriceGrosze}`}
                      api={api}
                      t={t}
                      locale={props.locale}
                      salon={salon}
                      product={x}
                    />
                    {history?.id === x.id ? null : (
                      <RecentMoves
                        api={api}
                        salon={salon}
                        product={x}
                        t={t}
                        locale={props.locale}
                      />
                    )}
                    <StockGroup>
                      <StockRow
                        label={words.history}
                        expanded={history?.id === x.id}
                        a11yLabel={fill(p.historyFor, { name: x.name })}
                        disabled={busy}
                        onPress={() =>
                          history?.id === x.id ? closeHistory() : void readHistory(x.id)
                        }
                      />
                      <StockRow
                        last
                        label={t.navigation.more}
                        expanded={showMore}
                        onPress={() => setShowMore(!showMore)}
                      />
                    </StockGroup>
                    {showMore && (
                      <View style={{ gap: 6 }}>
                        {x.barcode === null ? null : (
                          <Text style={styles.muted} testID="product-barcode">
                            {`${p.barcode}: ${x.barcode}`}
                          </Text>
                        )}
                        {x.stockQuantity !== null && x.stockQuantity > 0 ? (
                          <Text style={x.lowStock ? styles.warn : styles.muted}>
                            {fill(p.stockLeft, { n: String(forOrder(x, held).stockQuantity) })}
                            {x.lowStock ? ` · ${p.lowBadge}` : ''}
                          </Text>
                        ) : null}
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
                        <Text style={{ color: colors.text }} role="status">
                          {t.loading}
                        </Text>
                      )
                    ) : history.rows.length === 0 ? (
                      <Text style={styles.muted}>{p.historyEmpty}</Text>
                    ) : (
                      history.rows.map((r) => (
                        <StockMoveLine
                          key={r.id}
                          move={r}
                          t={t}
                          locale={props.locale}
                          disabled={busy || !!unconfirmed[x.id]}
                          onUndo={(id) => undoUse(x, id)}
                        />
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
// Keep the taller detail view out of the list row measurement cache.
const detailKey = (product: Product) => 'detail-' + product.id;

const CARD_MS = 60_000;
type CardReads = Map<string, { read: Promise<CatalogProduct>; at: number }>;

/** Share both pending and completed reads. A failed card can be requested again. */
export function createCatalogCardLoader(
  fetchCard: (id: string) => Promise<CatalogProduct>,
  reads: CardReads = new Map(),
) {
  return (id: string) => {
    const cached = reads.get(id);
    if (cached) return cached.read;
    const entry = {
      read: fetchCard(id).catch((cause: unknown) => {
        if (reads.get(id) === entry) reads.delete(id);
        throw cause;
      }),
      at: Date.now(),
    };
    reads.set(id, entry);
    return entry.read;
  };
}

function useCatalogCard(id: string | null, loadCard: (id: string) => Promise<CatalogProduct>) {
  const [result, setResult] = useState<
    { id: string; card: CatalogProduct } | { id: string; error: unknown } | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let current = true;
    loadCard(id).then(
      (card) => {
        if (current) setResult({ id, card });
      },
      (error: unknown) => {
        if (current) setResult({ id, error: error ?? null });
      },
    );
    return () => {
      current = false;
    };
  }, [id, loadCard, attempt]);
  const details = result?.id === id ? result : null;
  return {
    card: details && 'card' in details ? details.card : undefined,
    error: details && 'error' in details ? details.error : undefined,
    retry: () => {
      setResult(null);
      setAttempt((value) => value + 1);
    },
  };
}

/** The product being edited or taken for work, above its form. */
function EditedProduct({
  product,
  api,
  loadCard,
}: {
  product: Product;
  api: BusinessApi;
  loadCard: (id: string) => Promise<CatalogProduct>;
}) {
  const { card } = useCatalogCard(product.catalogProductId, loadCard);
  const { name, volume } = splitVolume(product.name);
  return (
    <View style={[styles.listCard, styles.productRow]}>
      <ProductPhoto expanded={false} photoId={card?.photoId} api={api} />
      <Text style={[styles.name, { flex: 1 }]}>{[name, volume].filter(Boolean).join(' · ')}</Text>
    </View>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.muted}>{label}</Text>
      {children}
    </View>
  );
}

function StepButton({
  label,
  sign,
  disabled,
  onPress,
}: {
  label: string;
  sign: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, disabled && { opacity: 0.5 }]}
    >
      <Text aria-hidden style={styles.stepText}>
        {sign}
      </Text>
    </Pressable>
  );
}

const ProductRow = memo(function ProductRow({
  product,
  t,
  api,
  loadCard,
  salon,
  closed,
  locale,
  expanded,
  primary,
  more,
  onToggle,
  onReload,
  children,
}: {
  product: Product;
  t: Dictionary;
  api: BusinessApi;
  loadCard: (id: string) => Promise<CatalogProduct>;
  salon: SalonChoice;
  closed: boolean;
  locale: Locale;
  expanded: boolean;
  primary: ReactNode;
  more: boolean;
  onToggle: (id: string | null) => void;
  onReload: () => Promise<void>;
  children: ReactNode;
}) {
  const id = product.catalogProductId;
  const { card, error, retry } = useCatalogCard(id, loadCard);
  const p = t.products;
  const price = useMemo(
    () =>
      Number.isFinite(product.priceGrosze)
        ? visitMoney(product.priceGrosze, salon.currency, locale, true)
        : '—',
    [product.priceGrosze, salon.currency, locale],
  );
  const stock =
    product.stockQuantity == null
      ? p.historyNotCounted
      : product.stockQuantity === 0
        ? p.stockNone
        : fill(t.shop.pieces, { n: String(product.stockQuantity) });
  const { name, volume } = splitVolume(product.name);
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
            <Text style={styles.name}>{name}</Text>
            {volume && <Text style={styles.muted}>{volume}</Text>}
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
          closed={closed}
          onReload={onReload}
        >
          {children}
          {id &&
            !card &&
            (error !== undefined ? (
              <View>
                <ErrorText>{errorText(error, t)}</ErrorText>
                <Button kind="secondary" label={t.day.refresh} onPress={retry} />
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

const styles = themedStyles(() => ({
  screen: { padding: 16, flexGrow: 1, backgroundColor: colors.background },
  listCard: { padding: 12, borderRadius: 16, backgroundColor: colors.card },
  detail: { gap: 14 },
  detailBody: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  detailAmounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  large: { width: 76, height: 76, borderRadius: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionButton: { flexGrow: 1, flexShrink: 1, flexBasis: 96, minWidth: 0 },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  stepper: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  step: {
    minWidth: 52,
    minHeight: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.soft,
  },
  stepText: { fontSize: 24, fontWeight: '600', color: colors.ink },
  pieces: { minHeight: 52, textAlign: 'center', fontSize: 20, fontWeight: '700' },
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
  productAmounts: { maxWidth: '100%', flexShrink: 1, alignItems: 'flex-end', marginLeft: 'auto' },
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
}));
