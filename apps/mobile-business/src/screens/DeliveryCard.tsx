import { FormCard, FormButton, FormGroup } from '../FormScrollView';
import { deliveryRequest, EMPTY_DELIVERY_TEXT } from '../../../shared/deliveryDetails';
import { missingPieces, type SentOrder } from '../../../shared/orderDraft';
import { orderWords } from '../../../shared/orderWords';
import { memo, useCallback, useEffect, useState } from 'react';
import {
  Platform,
  type LayoutChangeEvent,
  useWindowDimensions,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Product, type StockDelivery } from '../api';
import { errorText } from '../errors';
import { byCode, scannedDelivery, type DeliveryDraft } from '../scan';
import { useFormDraft } from '../formDrafts';
import { FieldError } from '../formFields';
import { fill, type Dictionary } from '../i18n';
import {
  checkDelivery,
  stockSubmission,
  stockRejected,
  type StockDraft,
  type DeliveryLine,
  forOrder,
  needsReorder,
  orderQuantity,
  parseDelivery,
} from '../stock';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { DeliveryDetails } from './DeliveryDetails';
import { DeliverySupplierPicker } from './DeliverySupplierPicker';
import { sentOn } from './StockOrderCard';
import { ProductScanner } from './ProductScanner';
import { invalidateSaleStock } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const EMPTY_DELIVERY: DeliveryDraft = { supplier: '', pieces: {} };

export function withDeliverySupplier(current: typeof EMPTY_DELIVERY, supplier: string) {
  return { ...current, supplier };
}

export function remainingDelivery(current: typeof EMPTY_DELIVERY, received: DeliveryLine[]) {
  const quantities = new Map(received.map((x) => [x.productId, x.quantity]));
  const pieces = Object.fromEntries(
    Object.entries(current.pieces).filter(
      ([id, value]) => !quantities.has(id) || quantities.get(id) !== parseDelivery(value),
    ),
  );
  return Object.keys(pieces).length ? { supplier: '', pieces } : EMPTY_DELIVERY;
}

export function deliveryErrorProduct(
  cause: unknown,
  lines: DeliveryLine[],
  submittedLines = lines,
) {
  if (
    !(cause instanceof ApiError) ||
    cause.status < 400 ||
    cause.status >= 500 ||
    cause.status === 408
  )
    return;
  for (const { path } of cause.details) {
    const match = /^items\.(\d+)\.(quantity|productId)$/.exec(path);
    if (match) return submittedLines[Number(match[1])]?.productId;
  }
  if (lines.length === 1) return lines[0]?.productId;
  if (cause.code === 'STOCK_LIMIT') {
    const over = lines.filter((x) => (x.before ?? 0) + x.quantity > 100_000);
    if (over.length === 1) return over[0]?.productId;
  }
}

// Both receipt and reconciliation replace the catalog in the parent screen.
function hasDeliveryStock(products: Product[], lines: DeliveryLine[]) {
  const ids = new Set<string>();
  for (const product of products) {
    if (!product?.id || ids.has(product.id)) return false;
    const count = product.stockQuantity;
    if (count !== null && (!Number.isInteger(count) || count < 0)) return false;
    ids.add(product.id);
  }
  return lines.every(({ productId }) => ids.has(productId));
}

// Reopening a delivery while it is being received must not book the same pieces twice.
type PendingDelivery = {
  done: Promise<{ message: string; failedItem?: string; needsRefresh?: boolean }>;
  onSaved: (result: StockDelivery) => void;
};
const pendingDeliveries = new WeakMap<SalonChoice, PendingDelivery>();

/**
 * Task 477: "Przyjmij dostawę" in the business app, as in the cabinet (476) — the whole order from
 * the supplier on one card: the pieces that came for each product, added to the stock in one
 * step. The products to order start with the suggested numbers of "Wyślij zamówienie" (task
 * 474), the others empty; with suppliers written, the card can show one supplier only.
 */
export function DeliveryCard(props: {
  api: BusinessApi;
  t: Dictionary;
  locale?: Locale;
  salon: SalonChoice;
  products: Product[];
  onRefresh?: (products: Product[]) => void;
  held?: ReadonlyMap<string, number>;
  sold30: ReadonlyMap<string, number>;
  vat?: number | null;
  /** A product with a scanned code was added: read the list again. */
  onAdded?: () => void;
  /** N75: what is on the way; undefined = not known yet. */
  orders?: readonly SentOrder[];
  /** The order to start with. */
  receive?: string;
  onSaved: (result: StockDelivery) => void;
}) {
  const w = orderWords[props.locale ?? 'pl'];
  const { api, t, salon, onSaved, locale = 'pl' } = props;
  const { fontScale } = useWindowDimensions();
  // Browser text adjustment changes the input height without changing fontScale.
  const [largeInput, setLargeInput] = useState(false);
  const stack = fontScale >= 1.5 || largeInput;
  const measureInput = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      const large = nativeEvent.layout.height > 50;
      if (large !== largeInput) setLargeInput(large);
    },
    [largeInput],
  );
  const p = t.products;
  const active = props.products.filter((x) => x.active);
  const [draft, setDraft] = useFormDraft(
    `delivery.${salon.orgId}.${salon.locationId}`,
    EMPTY_DELIVERY,
  );
  const [submission, setUnconfirmed] = useFormDraft<StockDraft>(
    `delivery.${salon.orgId}.${salon.locationId}.unconfirmed`,
    null,
  );
  const [text, setText] = useFormDraft(
    `delivery.${salon.orgId}.${salon.locationId}.details`,
    EMPTY_DELIVERY_TEXT,
  );
  const unconfirmed = Array.isArray(submission) ? submission : submission?.lines;
  const [pending, setPending] = useState(() => pendingDeliveries.get(salon));
  const busy = Boolean(pending);
  const [error, setError] = useState('');
  const [failedItem, setFailedItem] = useState<string>();
  const [needsRefresh, setNeedsRefresh] = useState(false);

  useEffect(() => {
    if (!pending) return;
    let open = true;
    pending.onSaved = onSaved;
    void pending.done.then(({ message, failedItem, needsRefresh }) => {
      if (open) {
        setPending(undefined);
        setFailedItem(failedItem);
        setNeedsRefresh(Boolean(needsRefresh));
        setError(message);
      }
    });
    return () => {
      open = false;
    };
  }, [pending, onSaved]);

  const sentOrders = props.orders?.filter((x) => x.status === 'sent') ?? [];
  const order = sentOrders.find((x) => x.id === draft.orderId);
  // Received or closed by somebody else meanwhile: the same pieces must not come twice.
  const orderGone = Boolean(draft.orderId && props.orders && !order && !unconfirmed);
  const missing = order && missingPieces(order);
  const [allRows, setAllRows] = useState(false);
  const { receive } = props;
  const blocked = Boolean(unconfirmed) || busy;
  const [begun, setBegun] = useState(false);
  useEffect(() => {
    if (begun || !receive || blocked) return;
    setBegun(true);
    setDraft((now) =>
      now.orderId === receive ? now : { supplier: '', pieces: {}, orderId: receive },
    );
  }, [receive, begun, blocked, setDraft]);

  const changeQuantity = useCallback(
    (id: string, value: string) => {
      setDraft((current) => ({ ...current, pieces: { ...current.pieces, [id]: value } }));
      if (!failedItem || failedItem === id) setError('');
    },
    [setDraft, failedItem],
  );

  const suppliers = [
    ...new Map(
      active
        .map((x) => x.supplier)
        .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
        .map((name) => [name.toLocaleLowerCase(), name]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const supplier =
    suppliers.find((name) => name.toLocaleLowerCase() === draft.supplier.toLocaleLowerCase()) ?? '';
  function selectSupplier(name: string) {
    setDraft((current) => withDeliverySupplier(current, name));
    setError('');
  }
  const shown = active.filter((x) =>
    order
      ? allRows || missing?.has(x.id) || draft.pieces[x.id]
      : supplier === '' || x.supplier?.toLocaleLowerCase() === supplier.toLocaleLowerCase(),
  );
  // Suggested amounts can change while the app is closed. Restore the actual submission.
  // Products of another supplier were not on the list then, so they keep their suggestion.
  const sentWith = Array.isArray(submission) ? undefined : submission?.supplier;
  const sameList = Boolean(unconfirmed) && (sentWith === undefined || sentWith === supplier);
  const submitted = new Map(unconfirmed?.map((x) => [x.productId, x.quantity]));
  const parsed = shown.map((product) => {
    const free = props.held ? forOrder(product, props.held) : product;
    const value =
      draft.pieces[product.id] ??
      (submitted.has(product.id)
        ? String(submitted.get(product.id))
        : sameList || draft.scanned
          ? ''
          : draft.orderId
            ? String(missing?.get(product.id) ?? '')
            : needsReorder(free)
              ? String(orderQuantity(free, props.sold30.get(product.id) ?? 0))
              : '');
    return { product, value, n: parseDelivery(value) };
  });
  const wrongPieces = parsed.some((r) => r.n === undefined);
  const lines = parsed.flatMap(({ product, n }) =>
    typeof n === 'number'
      ? [{ productId: product.id, quantity: n, before: product.stockQuantity }]
      : [],
  );
  const total = lines.reduce((sum, i) => sum + i.quantity, 0);
  const request = deliveryRequest(text, lines, salon.currency);
  const extra = {
    ...(order?.supplier ? { supplier: order.supplier } : {}),
    ...request.extra,
    ...(draft.orderId ? { orderId: draft.orderId } : {}),
  };
  const wrong = wrongPieces || request.wrong || orderGone;
  const came = new Map(lines.map((x) => [x.productId, x.quantity]));
  const stillMissing = [...(missing ?? [])].reduce(
    (sum, [id, n]) => sum + Math.max(0, n - (came.get(id) ?? 0)),
    0,
  );

  const save = (refreshOnly = false) => {
    if (pendingDeliveries.has(salon) || (!refreshOnly && (wrong || !lines.length))) return;
    setError('');
    function complete(result: StockDelivery, received: DeliveryLine[]) {
      setUnconfirmed(null);
      setDraft((current) => remainingDelivery(current, received));
      setText(EMPTY_DELIVERY_TEXT);
      invalidateSaleStock(salon, false);
      delivery.onSaved(result);
      return { message: '' };
    }
    let checking = Boolean(unconfirmed);
    async function submit() {
      if (unconfirmed) {
        const { products, status } = await withNetworkTimeout(
          checkDelivery(api, salon.orgId, salon.locationId, unconfirmed),
        );
        if (!hasDeliveryStock(products, unconfirmed)) {
          return { message: t.clients.bonus.changed, needsRefresh: true };
        }
        if (status === 'received') {
          return complete(
            {
              list: products,
              pieces: unconfirmed.reduce((sum, x) => sum + x.quantity, 0),
              products: unconfirmed.length,
            },
            unconfirmed,
          );
        }
        props.onRefresh?.(products);
        if (status === 'unknown') {
          return { message: t.clients.bonus.changed, needsRefresh: true };
        }
        checking = false;
        if (refreshOnly) return { message: '' };
        if (
          lines.length !== submitted.size ||
          lines.some((x) => submitted.get(x.productId) !== x.quantity)
        ) {
          setUnconfirmed(null);
          return { message: '' };
        }
      }
      // A receipt adds pieces. A different balance does not change the original request.
      const details = { items: request.items, extra };
      const previous = Array.isArray(submission) ? undefined : submission?.details;
      const sameDetails =
        !unconfirmed ||
        (JSON.stringify(previous?.extra ?? {}) === JSON.stringify(details.extra) &&
          request.items.every(
            (item) =>
              JSON.stringify(
                previous?.items.find((x) => x.productId === item.productId) ?? {
                  productId: item.productId,
                  quantity: item.quantity,
                },
              ) === JSON.stringify(item),
          ));
      // Nothing was received: other prices make it another request with a key of its own.
      const same = stockSubmission(sameDetails ? submission : null, unconfirmed ?? lines);
      const attempt = { ...same, supplier, details };
      setUnconfirmed(attempt);
      const byId = new Map(details.items.map((item) => [item.productId, item]));
      const payload = attempt.lines.map(
        ({ productId, quantity }) => byId.get(productId) ?? { productId, quantity },
      );
      try {
        // Keep the lock until the write settles. A read during a pending write can still show old stock.
        const result = await api.delivery(
          salon.orgId,
          salon.locationId,
          payload,
          attempt.key,
          ...(Object.keys(details.extra).length ? [details.extra] : []),
        );
        // A partial response may follow a committed write. Keep the key for reconciliation.
        if (
          !Array.isArray(result?.list) ||
          result.products !== payload.length ||
          result.pieces !== total ||
          !hasDeliveryStock(result.list, lines)
        )
          throw new Error('Incomplete delivery receipt');
        return complete(result, lines);
      } catch (e) {
        if (stockRejected(e)) setUnconfirmed(null);
        throw e;
      }
    }
    const delivery: PendingDelivery = {
      onSaved,
      done: submit()
        .catch((e: unknown) => ({
          message:
            e instanceof ApiError && e.code === 'STOCK_ORDER_CHANGED'
              ? w.changed
              : errorText(e, t) || t.offline.title,
          needsRefresh: checking,
          failedItem: checking ? undefined : deliveryErrorProduct(e, lines, unconfirmed ?? lines),
        }))
        .finally(() => pendingDeliveries.delete(salon)),
    };
    pendingDeliveries.set(salon, delivery);
    setPending(delivery);
  };

  return (
    <View testID="delivery">
      <FormCard>
        <Text role="heading" aria-level={3} style={styles.title}>
          {p.deliveryTitle}
        </Text>
        <Text style={styles.muted}>{p.deliveryHint}</Text>
        {sentOrders.length ? (
          <View
            role="group"
            accessibilityLabel={p.orderTitle}
            style={styles.choices}
            testID="delivery-orders"
          >
            {sentOrders.map((x) => {
              const selected = x.id === order?.id;
              return (
                <Pressable
                  key={x.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: busy }}
                  disabled={busy}
                  aria-pressed={selected}
                  style={[styles.filter, selected && styles.activeFilter]}
                  onPress={() => {
                    setDraft(
                      selected ? EMPTY_DELIVERY : { supplier: '', pieces: {}, orderId: x.id },
                    );
                    setAllRows(false);
                    setError('');
                  }}
                >
                  <Text style={[styles.filterText, selected && styles.activeText]}>
                    {[fill(w.orderOf, { date: sentOn(x, locale) }), x.supplier]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {orderGone ? <ErrorText>{w.changed}</ErrorText> : null}
        {order ? null : suppliers.length > 4 ? (
          <DeliverySupplierPicker
            t={t}
            suppliers={suppliers}
            value={supplier}
            disabled={busy}
            onChange={selectSupplier}
          />
        ) : suppliers.length > 0 ? (
          <View
            role="group"
            accessibilityLabel={p.supplier}
            style={styles.choices}
            testID="delivery-suppliers"
          >
            {['', ...suppliers].map((name) => (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityState={{ selected: supplier === name, disabled: busy }}
                disabled={busy}
                aria-pressed={supplier === name}
                style={[styles.filter, supplier === name && styles.activeFilter]}
                onPress={() => selectSupplier(name)}
              >
                <Text style={[styles.filterText, supplier === name && styles.activeText]}>
                  {name || p.supplierAll}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <ProductScanner
          t={t}
          locale={locale}
          disabled={busy}
          onScan={(code) => {
            const found = byCode(active, code);
            if (!found) return 'unknown';
            const next = scannedDelivery(draft, found);
            setDraft((current) => scannedDelivery(current, found));
            setError('');
            return { text: `${found.name}: ${next.pieces[found.id]}` };
          }}
          add={props.onAdded && { api, salon, vat: props.vat, onSaved: props.onAdded }}
        />
        {parsed.length === 0 ? <Text style={styles.muted}>{p.empty}</Text> : null}
        {parsed.map(({ product: x, value, n }, index) => (
          <DeliveryRow
            stack={stack}
            measure={Platform.OS === 'web' && index === 0 ? measureInput : undefined}
            key={x.id}
            product={x}
            p={p}
            busy={busy}
            value={value}
            ordered={missing?.has(x.id) ? fill(w.ordered, { n: String(missing.get(x.id)) }) : ''}
            missing={
              n !== undefined && (missing?.get(x.id) ?? 0) > (n ?? 0)
                ? fill(w.missing, { n: String(missing!.get(x.id)! - (n ?? 0)) })
                : ''
            }
            fieldError={n === undefined ? p.deliveryInvalid : failedItem === x.id ? error : ''}
            hasSaveError={!failedItem && !unconfirmed && Boolean(error) && n !== null}
            onChange={changeQuantity}
          />
        ))}
        {order && !allRows && shown.length < active.length ? (
          <Button kind="secondary" label={w.showAll} onPress={() => setAllRows(true)} />
        ) : null}
        {stillMissing ? (
          <Text style={styles.muted} testID="delivery-missing">
            {fill(w.stays, { n: String(stillMissing) })}
          </Text>
        ) : null}
        <DeliveryDetails
          t={t}
          locale={locale}
          salonCurrency={salon.currency}
          listSupplier={order?.supplier ?? supplier}
          products={parsed.filter((r) => typeof r.n === 'number').map((r) => r.product)}
          text={text}
          errors={request.errors}
          wrong={request.wrong}
          busy={busy}
          onChange={setText}
        />
        {error && !failedItem ? (
          <View nativeID="delivery-save-error">
            <ErrorText>! {error}</ErrorText>
          </View>
        ) : null}
        <View style={{ marginTop: 8 }}>
          {unconfirmed && !busy ? (
            <Button kind="secondary" label={t.day.refresh} onPress={() => save(true)} />
          ) : null}
          <FormButton
            label={fill(p.deliverySave, { n: String(total) })}
            busy={busy}
            disabled={wrong || lines.length === 0 || (Boolean(unconfirmed) && needsRefresh)}
            onPress={() => save()}
          />
          {draft !== EMPTY_DELIVERY || text !== EMPTY_DELIVERY_TEXT || unconfirmed ? (
            <Button
              kind="secondary"
              label={p.cancel}
              disabled={busy}
              onPress={() => {
                setDraft(EMPTY_DELIVERY);
                setText(EMPTY_DELIVERY_TEXT);
                setUnconfirmed(null);
                setNeedsRefresh(false);
                setError('');
              }}
            />
          ) : null}
        </View>
      </FormCard>
    </View>
  );
}

const DeliveryRow = memo(function DeliveryRow({
  product: x,
  p,
  busy,
  value,
  ordered,
  missing,
  fieldError,
  hasSaveError,
  stack,
  measure,
  onChange,
}: {
  product: Product;
  p: Dictionary['products'];
  busy: boolean;
  value: string;
  ordered: string;
  missing: string;
  fieldError: string;
  hasSaveError: boolean;
  stack: boolean;
  measure: ((event: LayoutChangeEvent) => void) | undefined;
  onChange: (id: string, value: string) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.details}>
        <Text style={styles.name}>{x.name}</Text>
        <Text style={styles.muted}>
          {x.stockQuantity === null
            ? p.stocktakeWasNone
            : fill(p.stocktakeWas, { n: String(x.stockQuantity) })}
          {ordered ? ` · ${ordered}` : ''}
        </Text>
        {missing ? <Text style={styles.warn}>{missing}</Text> : null}
      </View>
      <FormGroup style={[styles.quantity, stack && styles.fullWidth]}>
        <TextInput
          onLayout={measure}
          accessibilityLabel={fill(p.deliveryCame, { name: x.name })}
          accessibilityHint={fieldError || undefined}
          editable={!busy}
          aria-invalid={Boolean(fieldError)}
          aria-describedby={
            fieldError ? `delivery-error-${x.id}` : hasSaveError ? 'delivery-save-error' : undefined
          }
          placeholder="—"
          placeholderTextColor={colors.placeholder}
          keyboardType="number-pad"
          value={value}
          onChangeText={(text) => onChange(x.id, text)}
          style={[styles.input, Boolean(fieldError) && { borderColor: colors.danger }]}
        />
        {fieldError ? (
          <FieldError nativeID={`delivery-error-${x.id}`} message={fieldError} />
        ) : null}
      </FormGroup>
    </View>
  );
});

const styles = themedStyles(() => ({
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  filter: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 12,
    borderColor: colors.line,
  },
  activeFilter: { backgroundColor: colors.accent, borderColor: colors.accent },
  filterText: {
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  activeText: { color: colors.onAccent },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 },
  fullWidth: { flexBasis: '100%', width: '100%' },
  details: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 },
  quantity: { flexBasis: 100, flexGrow: 1, gap: 4 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  warn: { color: colors.danger, fontSize: 14, fontWeight: '600' },
  input: {
    minHeight: 44,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    color: colors.ink,
    textAlign: 'right',
  },
}));
