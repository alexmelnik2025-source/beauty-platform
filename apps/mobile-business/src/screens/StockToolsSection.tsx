import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { OrderBook } from '../../../shared/orderDraft';
import type { BusinessApi, Locale, Product, ProductList } from '../api';
import { formatPrice, todayIn } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { pluralForm } from '../plural';
import { reportRange } from '../reports';
import { shareCsv, shareText } from '../share';
import { forOrder, needsReorder, orderText, toOrderNames } from '../stock';
import { Button, colors, ErrorText } from '../ui';
import { csvTools, orderShareTools } from './csvTools';
import { DeliveryCard } from './DeliveryCard';
import { StockOrderCard } from './StockOrderCard';
import { withNetworkTimeout } from './HistoryScreen';
import { invalidateSaleStock } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';
import { StockGroup, stockNumbers, StockRow, StockTiles } from './StockParts';
import { StocktakeCard } from './StocktakeCard';
import { stockWorkWords } from './stockWorkWords';
import { themedStyles } from '../theme';

/**
 * "Magazyn" in the shop settings: everything done with the stock of many products at once —
 * a delivery, a stocktake, the order for the suppliers, the value of the stock and its CSV files.
 */
export function StockToolsSection({
  api,
  t,
  locale,
  salon,
  inventory,
  onProductsChanged,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  inventory: ProductList | null;
  onProductsChanged: (products: Product[]) => void;
}) {
  const p = t.products;
  const w = stockWorkWords[locale];
  const products = inventory?.products;
  const held = useMemo(
    () => new Map(inventory?.reserved?.map((row) => [row.productId, row.quantity])),
    [inventory?.reserved],
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [lowOpen, setLowOpen] = useState(false);
  const [suppliersOpen, setSuppliersOpen] = useState(false);
  const [valueOpen, setValueOpen] = useState(false);
  /** Task 461: pieces sold at the visits of the last 30 days, by product. */
  const sold30 = useMemo(
    () => new Map(inventory?.sold30Days?.map((x) => [x.productId, x.quantity])),
    [inventory?.sold30Days],
  );
  const orderStock = useMemo(
    () => ({
      sold30,
      work30: new Map(inventory?.inWork30Days?.map((x) => [x.productId, x.quantity])),
      held,
    }),
    [inventory?.inWork30Days, sold30, held],
  );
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
  /** N75: the order drafts and what is on the way, read when they are needed. */
  const [book, setBook] = useState<OrderBook>();
  const [bookError, setBookError] = useState('');
  const [bookAttempt, readBook] = useState(0);
  const [receiving, setReceiving] = useState<string>();
  const needsBook = lowOpen || deliveryOpen;
  useEffect(() => {
    if (!needsBook) return;
    setBookError('');
    const read = screenRead(() => readBook((n) => n + 1));
    withNetworkTimeout(
      api.stockOrders(salon.orgId, salon.locationId, read.signal),
      read.signal,
    ).then(
      (next) => {
        if (read.signal.aborted) return;
        if (Array.isArray(next?.orders)) setBook(next);
        else setBookError(t.error.network);
      },
      (cause) => {
        if (!read.signal.aborted) setBookError(errorText(cause, t) || t.error.network);
      },
    );
    return () => read.abort();
  }, [api, needsBook, salon.orgId, salon.locationId, bookAttempt, t]);
  const money = (hundredths: number) => formatPrice(hundredths, salon.currency, locale);

  /** N74: a product with a scanned code was added while receiving or counting. */
  const readAgain = () => {
    invalidateSaleStock(salon, false);
    void withNetworkTimeout(api.products(salon.orgId, salon.locationId)).then(
      (list) => onProductsChanged(list.products),
      () => undefined,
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
          api.stockHistoryCsv(salon.orgId, salon.locationId, from, to, locale),
        );
      } else {
        file = await withNetworkTimeout(
          api.stockCsv(salon.orgId, salon.locationId, locale, csvFor || null, csvToOrder),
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
    const toOrder = (products ?? []).map((x) => forOrder(x, held)).filter(needsReorder);
    return { countedSize: counted.length, stockPieces, stockValue, stockCost, suppliers, toOrder };
  }, [products, held]);
  const csvFor = suppliers.includes(csvSupplier) ? csvSupplier : '';

  const summary = useMemo(() => {
    if (!products) return '';
    const active = products.filter((x) => x.active);
    return fill(pluralForm(locale, active.length) === 'one' ? t.shop.summaryOne : t.shop.summary, {
      shown: String(active.filter((x) => x.inSalonShop).length),
      all: String(active.length),
    });
  }, [products, t.shop, locale]);
  const stockWorth =
    countedSize > 0 ? (
      <Text style={styles.text} testID="products-stock-value">
        {fill(p.stockValue, {
          amount: stockValue === null ? '—' : money(stockValue),
          n: String(stockPieces),
        })}
        {stockCost !== null ? ` ${fill(p.stockCostValue, { amount: money(stockCost) })}` : ''}
      </Text>
    ) : null;
  const filled = !!products?.length;
  const perSupplier = suppliers.map((name) => [
    name,
    (products ?? []).filter((x) => x.supplier?.toLocaleLowerCase() === name.toLocaleLowerCase())
      .length,
  ]);
  // An opened part stands right under its row, between the rows.
  const actions: {
    label: string;
    a11yLabel?: string;
    sub?: string;
    value?: string;
    open: boolean;
    toggle: () => void;
    panel: ReactNode;
  }[] = [
    ...(filled
      ? [
          {
            label: p.delivery,
            open: deliveryOpen,
            toggle: () => {
              setDeliveryOpen(!deliveryOpen);
              setReceiving(undefined);
              setDeliveryDone('');
            },
            panel: (
              <>
                {deliveryOpen && products && products.length > 0 ? (
                  <DeliveryCard
                    held={held}
                    key={`delivery.${salon.orgId}.${salon.locationId}.${receiving ?? ''}`}
                    orders={book?.orders}
                    receive={receiving}
                    onRefresh={onProductsChanged}
                    api={api}
                    t={t}
                    locale={locale}
                    salon={salon}
                    products={products}
                    sold30={sold30}
                    vat={inventory?.productVatPercent}
                    onAdded={readAgain}
                    onSaved={(result) => {
                      onProductsChanged(result.list);
                      setDeliveryOpen(false);
                      setReceiving(undefined);
                      readBook((n) => n + 1);
                      setDeliveryDone(
                        fill(p.deliveryDone, {
                          pieces: String(result.pieces),
                          products: String(result.products),
                        }),
                      );
                    }}
                  />
                ) : null}
              </>
            ),
          },
          {
            label: p.stocktake,
            open: stocktake,
            toggle: () => {
              setStocktake(!stocktake);
              setStocktakeDone('');
            },
            panel: (
              <>
                {stocktake && products && products.length > 0 ? (
                  <StocktakeCard
                    key={'stocktake.' + salon.orgId + '.' + salon.locationId}
                    onRefresh={onProductsChanged}
                    api={api}
                    t={t}
                    locale={locale}
                    vat={inventory?.productVatPercent}
                    onAdded={readAgain}
                    salon={salon}
                    products={products}
                    onSaved={(result) => {
                      onProductsChanged(result.products);
                      setStocktake(false);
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
              </>
            ),
          },
          {
            label: p.toOrderFilter,
            value: toOrder.length ? String(toOrder.length) : undefined,
            open: lowOpen,
            toggle: () => setLowOpen(!lowOpen),
            panel: (
              <>
                {lowOpen && products && !toOrder.length ? (
                  <Text style={styles.muted} role="status" accessibilityLiveRegion="polite">
                    {p.nothingToOrder}
                  </Text>
                ) : null}
                {lowOpen && toOrder.length > 0 ? (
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
                {lowOpen && products && book ? (
                  <StockOrderCard
                    api={api}
                    t={t}
                    locale={locale}
                    salon={salon}
                    products={products}
                    stock={orderStock}
                    book={book}
                    onBook={setBook}
                    onReceive={(order) => {
                      setReceiving(order.id);
                      setDeliveryDone('');
                      setDeliveryOpen(true);
                      setLowOpen(false);
                    }}
                  />
                ) : null}
                {lowOpen && !book && bookError ? (
                  <View>
                    <ErrorText>{bookError}</ErrorText>
                    <Button
                      kind="secondary"
                      label={t.retry}
                      onPress={() => readBook((n) => n + 1)}
                    />
                  </View>
                ) : null}
                {/* Without the saved orders the text can still be sent. */}
                {lowOpen && !book && toOrder.length > 0 ? (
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
              </>
            ),
          },
        ]
      : []),
    ...(suppliers.length
      ? [
          {
            label: w.suppliers,
            value: String(suppliers.length),
            open: suppliersOpen,
            toggle: () => setSuppliersOpen(!suppliersOpen),
            panel: (
              <View style={{ gap: 4 }} testID="stock-suppliers">
                {perSupplier.map(([name, n]) => (
                  <Text key={name} style={styles.text}>{`${name} · ${n}`}</Text>
                ))}
              </View>
            ),
          },
        ]
      : []),
    ...(countedSize > 0
      ? [
          {
            label: w.value,
            open: valueOpen,
            toggle: () => setValueOpen(!valueOpen),
            // "Więcej" shows the same sentence.
            panel: moreOpen ? null : stockWorth,
          },
        ]
      : []),
    {
      label: t.navigation.more,
      a11yLabel: p.moreStockActions,
      open: moreOpen,
      toggle: () => setMoreOpen(!moreOpen),
      panel: (
        <View style={styles.controls}>
          {stockWorth}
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
      ),
    },
  ];
  const groups: (typeof actions)[] = [[]];
  for (const action of actions) {
    groups.at(-1)!.push(action);
    if (action.open && action.panel) groups.push([]);
  }
  return (
    <View style={styles.operations}>
      {summary ? <Text style={styles.muted}>{summary}</Text> : null}
      {countedSize > 0 ? <StockTiles numbers={stockNumbers(inventory)} locale={locale} /> : null}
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
      {toOrder.length > 0 ? (
        <StockGroup title={w.todo}>
          <StockRow
            last
            testID="stock-low"
            label={w.low}
            sub={
              toOrder
                .map((x) => x.name)
                .slice(0, 3)
                .join(', ') + (toOrder.length > 3 ? '…' : '')
            }
            value={String(toOrder.length)}
            expanded={lowOpen}
            onPress={() => setLowOpen(!lowOpen)}
          />
        </StockGroup>
      ) : null}
      {groups.map((group, g) =>
        group.length ? (
          <Fragment key={group[0]!.label}>
            <StockGroup title={g === 0 ? w.want : undefined}>
              {group.map((action, i) => (
                <StockRow
                  key={action.label}
                  last={i === group.length - 1}
                  label={action.label}
                  a11yLabel={action.a11yLabel}
                  value={action.value}
                  expanded={action.open}
                  onPress={action.toggle}
                />
              ))}
            </StockGroup>
            {group.at(-1)!.open ? group.at(-1)!.panel : null}
          </Fragment>
        ) : null,
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  operations: { gap: 12 },
  controls: { gap: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  warn: { color: colors.danger, fontSize: 14 },
}));
