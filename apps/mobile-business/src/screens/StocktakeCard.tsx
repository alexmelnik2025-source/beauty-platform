import { FormCard, FormButton, FormGroup } from '../FormScrollView';
import { memo, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  Platform,
  type LayoutChangeEvent,
  useWindowDimensions,
  Text,
  TextInput,
  View,
} from 'react-native';
import { countWords } from '../../../shared/countWords';
import { ApiError, type BusinessApi, type Locale, type Product, type Stocktake } from '../api';
import { errorText } from '../errors';
import { invalidateSaleStock } from './ProductSalesSection';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { byCode, settleCount, type CountEntry } from '../scan';
import {
  stockSubmission,
  stockRejected,
  type StockDraft,
  stocktakeCount,
  type DeliveryLine,
} from '../stock';
import { Button, colors, ErrorText } from '../ui';
import { ProductScanner } from './ProductScanner';
import { StockRow } from './StockParts';
import { useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

export function stocktakeErrorProduct(cause: unknown, changes: { productId: string }[]) {
  if (cause instanceof ApiError && cause.status === 400) {
    for (const { path } of cause.details) {
      const match = /^counts\.(\d+)\.(quantity|productId)$/.exec(path);
      if (match) return changes[Number(match[1])]?.productId;
    }
  }
  return changes.length === 1 ? changes[0]?.productId : undefined;
}

// Only reconcile counts that were actually submitted and had no definite response.
export function confirmedStocktake(
  lines: DeliveryLine[] | null,
  products: Product[],
): Stocktake | null {
  if (!lines?.length) return null;
  const stock = new Map(products.map((x) => [x.id, x.stockQuantity]));
  if (lines.some(({ productId, quantity }) => stock.get(productId) !== quantity)) return null;
  return { products, ...stocktakeTotals(lines) };
}

function stocktakeTotals(lines: DeliveryLine[]) {
  let missingPieces = 0;
  let extraPieces = 0;
  for (const { quantity, before } of lines) {
    if (before === null) continue;
    missingPieces += Math.max(0, before - quantity);
    extraPieces += Math.max(0, quantity - before);
  }
  return { changed: lines.length, missingPieces, extraPieces };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);

function validQuantity(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function checkedProducts<T extends { products: Product[] }>(
  result: T,
  submitted?: DeliveryLine[],
): T {
  if (!Array.isArray(result?.products)) throw new Error('Missing stocktake products');
  const ids = new Set<string>();
  for (const product of result.products) {
    if (
      typeof product?.id !== 'string' ||
      !product.id.trim() ||
      ids.has(product.id) ||
      typeof product.name !== 'string' ||
      !product.name.trim() ||
      (product.stockQuantity !== null && !validQuantity(product.stockQuantity))
    )
      throw new Error('Invalid stocktake product');
    ids.add(product.id);
  }
  // The list is read after the transaction. A sale may already have changed quantities.
  if (submitted?.some(({ productId }) => !ids.has(productId)))
    throw new Error('Missing counted product');
  return result;
}

export function loadStocktake(
  api: Pick<BusinessApi, 'products'>,
  salon: Pick<SalonChoice, 'orgId' | 'locationId'>,
  retry: () => void,
) {
  const controller = screenRead(retry);
  const { signal } = controller;
  const request = withNetworkTimeout(
    api.products(salon.orgId, salon.locationId, signal),
    signal,
  ).then(checkedProducts);
  return { controller, request };
}

// Plain strings are drafts from older versions.
const EMPTY_COUNTS: Record<string, string | CountEntry> = {};

const StocktakeRow = memo(function StocktakeRow({
  product,
  draft,
  busy,
  count,
  saveError,
  p,
  stack,
  measure,
  onChange,
}: {
  product: Product;
  draft: string | undefined;
  busy: boolean;
  count: number | null | undefined;
  saveError: string | undefined;
  p: Dictionary['products'];
  stack: boolean;
  measure: ((event: LayoutChangeEvent) => void) | undefined;
  onChange: (id: string, value: string, before: number | null) => void;
}) {
  const { id, name, stockQuantity } = product;
  const diff = typeof count === 'number' && stockQuantity !== null ? count - stockQuantity : 0;
  const invalid = count === undefined;
  const fieldError = invalid ? fill(p.orderPieces, { n: '0–100 000' }) : saveError;
  const errorId = `stocktake-error-${id}`;
  return (
    <View style={styles.product} testID="stocktake-row">
      <View style={[styles.row, stack && styles.stacked]}>
        <View style={stack ? undefined : styles.details}>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.muted}>
            {stockQuantity === null
              ? p.stocktakeWasNone
              : fill(p.stocktakeWas, { n: String(stockQuantity) })}
            {diff !== 0
              ? ` · ${fill(diff < 0 ? p.stocktakeMissing : p.stocktakeExtra, { n: String(Math.abs(diff)) })}`
              : ''}
          </Text>
        </View>
        <FormGroup style={[styles.field, stack && styles.fullWidth]}>
          <TextInput
            onLayout={measure}
            accessibilityLabel={fill(p.stocktakeCount, { name })}
            accessibilityHint={fieldError}
            aria-invalid={Boolean(fieldError)}
            aria-describedby={fieldError ? errorId : undefined}
            placeholder="—"
            placeholderTextColor={colors.placeholder}
            keyboardType="number-pad"
            editable={!busy}
            value={draft ?? String(stockQuantity ?? '')}
            onChangeText={(value) => onChange(id, value, stockQuantity)}
            style={[styles.input, Boolean(fieldError) && styles.invalidInput]}
          />
          {fieldError ? (
            <Text
              role="alert"
              accessibilityLiveRegion="polite"
              nativeID={errorId}
              style={styles.warn}
            >
              ! {fieldError}
            </Text>
          ) : null}
        </FormGroup>
      </View>
    </View>
  );
});

export function StocktakeCard(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  locale?: Locale;
  vat?: number | null;
  /** A product with a scanned code was added: read the list again. */
  onAdded?: () => void;
  products: Product[];
  onRefresh: (products: Product[]) => void;
  onSaved: (result: Stocktake) => void;
}) {
  const { api, t, salon, products, locale = 'pl' } = props;
  const w = countWords[locale];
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
  const [drafts, setDrafts] = useFormDraft(
    `stocktake.${salon.orgId}.${salon.locationId}.counts`,
    EMPTY_COUNTS,
  );
  const [submission, setUnconfirmed] = useFormDraft<StockDraft>(
    `stocktake.${salon.orgId}.${salon.locationId}.unconfirmed`,
    null,
  );
  const unconfirmed = Array.isArray(submission) ? submission : (submission?.lines ?? null);
  const lifetime = useScreenLifetime(salon);
  const saving = useRef(false);
  const [restored] = useState(() => Object.keys(drafts).length > 0);
  const [busy, setBusy] = useState(restored);
  const [error, setError] = useState<{ message: string; productId?: string } | null>(null);

  function complete(result: Stocktake, signal: AbortSignal) {
    invalidateSaleStock(salon, false);
    setUnconfirmed(null);
    // A reopened card may already contain edits made while this request was in flight.
    setDrafts((current) =>
      Object.fromEntries(Object.entries(current).filter(([id, value]) => drafts[id] !== value)),
    );
    if (!signal.aborted) props.onSaved(result);
  }

  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const acceptRestored = useEffectEvent((fresh: Product[], signal: AbortSignal) => {
    const saved = confirmedStocktake(unconfirmed, fresh);
    if (saved) complete(saved, signal);
    else props.onRefresh(fresh);
  });
  useEffect(() => {
    if (!restored) return;
    const { controller, request } = loadStocktake(api, salon, retry);
    const { signal } = controller;
    setBusy(true);
    setLoadFailed(false);
    setError(null);
    void request
      .then(
        (result) => {
          if (!signal.aborted) acceptRestored(result.products, signal);
        },
        (cause) => {
          if (signal.aborted) return;
          setLoadFailed(true);
          setError({ message: errorText(cause, t) || t.offline.title });
        },
      )
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [restored, api, salon, attempt, retry, t]);

  const changeCount = useCallback(
    (id: string, value: string, before: number | null) => {
      setUnconfirmed(null);
      setDrafts((previous) => ({
        ...previous,
        [id]: { value, before, at: new Date().toISOString() },
      }));
      setError((previous) => (previous?.productId && previous.productId !== id ? previous : null));
    },
    [setDrafts, setUnconfirmed],
  );

  /** One piece more. Counting starts from the first scan, not from the number in the app. */
  function scan(code: string) {
    const found = byCode(products, code);
    if (!found) return 'unknown';
    const plusOne = (current: typeof EMPTY_COUNTS): CountEntry => {
      const entry = current[found.id];
      const value = typeof entry === 'string' ? entry : entry?.value;
      const count = String((stocktakeCount(value, null) ?? 0) + 1);
      return typeof entry === 'object'
        ? { ...entry, value: count }
        : { value: count, before: found.stockQuantity, at: new Date().toISOString() };
    };
    setUnconfirmed(null);
    setDrafts((current) => ({ ...current, [found.id]: plusOne(current) }));
    setError(null);
    return { text: `${found.name}: ${plusOne(drafts).value}` };
  }

  // A piece sold while the salon counts is taken off the count, so nobody counts again.
  const moved = products.flatMap((product) => {
    const entry = drafts[product.id];
    return typeof entry === 'object' && entry.at && entry.before !== product.stockQuantity
      ? [product.id]
      : [];
  });
  const settle = useEffectEvent(async (ids: string[], signal: AbortSignal) => {
    for (const id of ids) {
      const stock = products.find((product) => product.id === id)?.stockQuantity ?? null;
      const history = await withNetworkTimeout(
        api.stockHistory(salon.orgId, salon.locationId, id),
        signal,
      ).catch(() => null);
      if (signal.aborted) return;
      if (!Array.isArray(history?.movements)) continue;
      setDrafts((current) => {
        const entry = current[id];
        const settled =
          typeof entry === 'object' && entry.before !== stock
            ? settleCount(entry, stock, history.movements)
            : null;
        return settled ? { ...current, [id]: settled } : current;
      });
    }
  });
  const movedIds = busy || unconfirmed ? '' : moved.join(' ');
  useEffect(() => {
    if (!movedIds) return;
    const controller = new AbortController();
    void settle(movedIds.split(' '), controller.signal);
    return () => controller.abort();
  }, [movedIds]);

  const changes: DeliveryLine[] = [];
  let invalid = false;
  const rows = products.map((product, index) => {
    const entry = drafts[product.id];
    const draft = typeof entry === 'string' ? entry : entry?.value;
    const stale = typeof entry === 'object' && entry.before !== product.stockQuantity;
    if (stale) invalid = true;
    const count = stocktakeCount(draft, product.stockQuantity);
    if (count === undefined) invalid = true;
    else if (typeof count === 'number' && count !== product.stockQuantity) {
      changes.push({ productId: product.id, quantity: count, before: product.stockQuantity });
    }
    return (
      <StocktakeRow
        stack={stack}
        measure={Platform.OS === 'web' && index === 0 ? measureInput : undefined}
        key={product.id}
        product={product}
        draft={draft}
        busy={busy || loadFailed}
        count={count}
        saveError={
          stale
            ? t.clients.bonus.changed
            : error?.productId === product.id
              ? error.message
              : undefined
        }
        p={p}
        onChange={changeCount}
      />
    );
  });
  const counted = products.flatMap((product) => {
    const entry = drafts[product.id];
    const count = stocktakeCount(
      typeof entry === 'string' ? entry : entry?.value,
      product.stockQuantity,
    );
    return entry !== undefined && typeof count === 'number'
      ? [{ product, count, during: typeof entry === 'object' ? (entry.during ?? 0) : 0 }]
      : [];
  });
  const disabled = loadFailed || invalid || (!unconfirmed && changes.length === 0);

  const save = async () => {
    if (saving.current || disabled) return;
    const signal = lifetime.current!.signal;
    saving.current = true;
    setBusy(true);
    setError(null);
    let submitted = changes;
    try {
      const fresh = await withNetworkTimeout(
        api.products(salon.orgId, salon.locationId, signal),
        signal,
      ).then(checkedProducts);
      if (signal.aborted) return;
      const saved = confirmedStocktake(unconfirmed, fresh.products);
      if (saved) return complete(saved, signal);
      const previous = new Map(products.map((x) => [x.id, x.stockQuantity]));
      if (
        fresh.products.length !== products.length ||
        fresh.products.some((x) => previous.get(x.id) !== x.stockQuantity)
      ) {
        props.onRefresh(fresh.products);
        setError({ message: t.clients.bonus.changed });
        return;
      }
      if (!changes.length) return;
      const attempt = stockSubmission(submission, changes);
      setUnconfirmed(attempt);
      // A retry reuses the original request order, even after the list was reordered.
      submitted = attempt.lines;
      const counts = submitted.map(({ productId, quantity, before }) => ({
        productId,
        quantity,
        expectedQuantity: before,
      }));
      try {
        const result = await withNetworkTimeout(
          api.stocktake(salon.orgId, salon.locationId, counts, attempt.key),
        ).then((receipt) => checkedProducts(receipt, submitted));
        // Totals describe the transaction, even if a later sale changed the returned stock.
        const expected = stocktakeTotals(submitted);
        if (
          result.changed !== expected.changed ||
          result.missingPieces !== expected.missingPieces ||
          result.extraPieces !== expected.extraPieces
        )
          throw new Error('Incomplete stocktake receipt');
        complete(result, signal);
      } catch (cause) {
        if (stockRejected(cause)) setUnconfirmed(null);
        if (cause instanceof ApiError && cause.code === 'STOCK_CHANGED' && !signal.aborted) {
          // ApiError does not expose changedProducts. Read current quantities for all rows.
          const latest = await withNetworkTimeout(
            api.products(salon.orgId, salon.locationId, signal),
            signal,
          ).then(checkedProducts);
          if (!signal.aborted) {
            props.onRefresh(latest.products);
            setError({ message: t.clients.bonus.changed });
          }
          return;
        }
        throw cause;
      }
    } catch (e) {
      if (!signal.aborted)
        setError({
          message: errorText(e, t) || t.error.network,
          productId: stocktakeErrorProduct(e, submitted),
        });
    } finally {
      saving.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  return (
    <View testID="stocktake" role="group" accessibilityLabel={p.stocktakeTitle} accessible={false}>
      <FormCard>
        <Text role="heading" aria-level={3} style={styles.title}>
          {p.stocktakeTitle}
        </Text>
        <ProductScanner
          t={t}
          locale={locale}
          disabled={busy || loadFailed}
          onScan={scan}
          add={props.onAdded && { api, salon, vat: props.vat, onSaved: props.onAdded }}
        />
        {rows.length === 0 ? <Text style={styles.muted}>{p.empty}</Text> : null}
        {rows}
        {counted.length ? (
          <View testID="stocktake-differences" style={{ marginTop: 14 }}>
            <Text role="heading" aria-level={4} style={styles.title}>
              {w.differences}
            </Text>
            {counted.map(({ product, count, during }, i) => {
              const was = product.stockQuantity;
              const diff = was === null ? 0 : count - was;
              return (
                <StockRow
                  key={product.id}
                  last={i === counted.length - 1}
                  label={product.name}
                  sub={[
                    was === null ? p.stocktakeWasNone : fill(w.expected, { n: String(was) }),
                    during !== 0 && fill(w.during, { n: signed(during) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  value={diff === 0 ? `${count} ✓` : `${count} · ${signed(diff)}`}
                  warn={diff < 0}
                />
              );
            })}
            {counted.length < products.length ? (
              <Text style={styles.muted}>
                {fill(w.rest, { n: String(products.length - counted.length) })}
              </Text>
            ) : null}
          </View>
        ) : null}
        {error && !error.productId ? <ErrorText>{error.message}</ErrorText> : null}
        <View style={{ marginTop: 8, gap: 8 }}>
          {loadFailed ? <Button kind="secondary" label={t.retry} onPress={retry} /> : null}
          <FormButton
            label={p.stocktakeSave}
            busy={busy}
            disabled={disabled}
            onPress={() => void save()}
          />
          {Object.keys(drafts).length > 0 ? (
            <Button
              kind="secondary"
              label={p.cancel}
              disabled={busy}
              onPress={() => {
                setDrafts(EMPTY_COUNTS);
                setUnconfirmed(null);
                setLoadFailed(false);
                setError(null);
              }}
            />
          ) : null}
        </View>
      </FormCard>
    </View>
  );
}

const styles = themedStyles(() => ({
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  product: { marginTop: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  fullWidth: { width: '100%' },
  details: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  warn: { color: colors.danger, fontSize: 14, marginTop: 4, textAlign: 'right' },
  invalidInput: { borderColor: colors.danger },
  field: { width: 116, maxWidth: '100%' },
  input: {
    minWidth: 0,
    minHeight: 44,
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
