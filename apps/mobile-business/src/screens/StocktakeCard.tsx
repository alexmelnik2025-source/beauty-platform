import { FormCard, FormButton, FormGroup } from '../FormScrollView';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Product, type Stocktake } from '../api';
import { errorText } from '../errors';
import { invalidateSaleStock } from './ProductSalesSection';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { stocktakeCount } from '../stock';
import { Button, colors, ErrorText } from '../ui';
import { useScreenLifetime } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

export function stocktakeErrorProduct(cause: unknown, changes: { productId: string }[]) {
  if (cause instanceof ApiError && cause.status === 400) {
    for (const { path } of cause.details) {
      const match = /^counts\.(\d+)\.(quantity|productId)$/.exec(path);
      if (match) return changes[Number(match[1])]?.productId;
    }
  }
  return changes.length === 1 ? changes[0]?.productId : undefined;
}

const EMPTY_COUNTS: Record<string, string> = {};

const StocktakeRow = memo(function StocktakeRow({
  product,
  draft,
  busy,
  count,
  saveError,
  p,
  onChange,
}: {
  product: Product;
  draft: string | undefined;
  busy: boolean;
  count: number | null | undefined;
  saveError: string | undefined;
  p: Dictionary['products'];
  onChange: (id: string, value: string) => void;
}) {
  const { id, name, stockQuantity } = product;
  const diff = typeof count === 'number' && stockQuantity !== null ? count - stockQuantity : 0;
  const invalid = count === undefined;
  const fieldError = invalid ? fill(p.orderPieces, { n: '0–100 000' }) : saveError;
  const errorId = `stocktake-error-${id}`;
  return (
    <View style={styles.product} testID="stocktake-row">
      <View style={styles.row}>
        <View style={styles.details}>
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
        <FormGroup style={styles.field}>
          <TextInput
            accessibilityLabel={fill(p.stocktakeCount, { name })}
            accessibilityHint={fieldError}
            aria-invalid={Boolean(fieldError)}
            aria-describedby={fieldError ? errorId : undefined}
            placeholder="—"
            placeholderTextColor={colors.placeholder}
            keyboardType="number-pad"
            editable={!busy}
            value={draft ?? String(stockQuantity ?? '')}
            onChangeText={(value) => onChange(id, value)}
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
  products: Product[];
  onRefresh: (products: Product[]) => void;
  onSaved: (result: Stocktake) => void;
}) {
  const { api, t, salon, products } = props;
  const p = t.products;
  const [drafts, setDrafts] = useFormDraft(
    `stocktake.${salon.orgId}.${salon.locationId}.counts`,
    EMPTY_COUNTS,
  );
  const lifetime = useScreenLifetime(salon);
  const saving = useRef(false);
  const [restored] = useState(() => Object.keys(drafts).length > 0);
  const [busy, setBusy] = useState(restored);
  const [error, setError] = useState<{ message: string; productId?: string } | null>(null);

  const refresh = useRef(props.onRefresh);
  useEffect(() => {
    refresh.current = props.onRefresh;
  }, [props.onRefresh]);
  useEffect(() => {
    if (!restored) return;
    const signal = lifetime.current!.signal;
    void api
      .products(salon.orgId, salon.locationId)
      .then(
        (result) => {
          if (!signal.aborted) refresh.current(result.products);
        },
        (cause) => {
          if (!signal.aborted) setError({ message: errorText(cause, t) || t.offline.title });
        },
      )
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
  }, [restored, api, salon, lifetime, t]);

  const changeCount = useCallback(
    (id: string, value: string) => {
      setDrafts((previous) => ({ ...previous, [id]: value }));
      setError((previous) => (previous?.productId && previous.productId !== id ? previous : null));
    },
    [setDrafts],
  );

  const changes: { productId: string; quantity: number }[] = [];
  let invalid = false;
  const rows = products.map((product) => {
    const draft = drafts[product.id];
    const count = stocktakeCount(draft, product.stockQuantity);
    if (count === undefined) invalid = true;
    else if (typeof count === 'number' && count !== product.stockQuantity) {
      changes.push({ productId: product.id, quantity: count });
    }
    return (
      <StocktakeRow
        key={product.id}
        product={product}
        draft={draft}
        busy={busy}
        count={count}
        saveError={error?.productId === product.id ? error.message : undefined}
        p={p}
        onChange={changeCount}
      />
    );
  });
  const disabled = invalid || changes.length === 0;

  const save = async () => {
    if (saving.current || disabled) return;
    const signal = lifetime.current!.signal;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      const fresh = await api.products(salon.orgId, salon.locationId);
      if (signal.aborted) return;
      const previous = new Map(products.map((x) => [x.id, x.stockQuantity]));
      if (
        fresh.products.length !== products.length ||
        fresh.products.some((x) => previous.get(x.id) !== x.stockQuantity)
      ) {
        props.onRefresh(fresh.products);
        setError({ message: t.clients.bonus.changed });
        return;
      }
      const result = await api.stocktake(salon.orgId, salon.locationId, changes);
      invalidateSaleStock(salon, false);
      // A reopened card may already contain edits made while this request was in flight.
      setDrafts((current) =>
        Object.fromEntries(Object.entries(current).filter(([id, value]) => drafts[id] !== value)),
      );
      if (!signal.aborted) props.onSaved(result);
    } catch (e) {
      if (!signal.aborted)
        setError({
          message: errorText(e, t) || t.error.network,
          productId: stocktakeErrorProduct(e, changes),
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
        {rows.length === 0 ? <Text style={styles.muted}>{p.empty}</Text> : null}
        {rows}
        {error && !error.productId ? <ErrorText>{error.message}</ErrorText> : null}
        <View style={{ marginTop: 8, gap: 8 }}>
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
                setError(null);
              }}
            />
          ) : null}
        </View>
      </FormCard>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  product: { marginTop: 8 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  details: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  warn: { color: colors.danger, fontSize: 14, marginTop: 4, textAlign: 'right' },
  invalidInput: { borderColor: colors.danger },
  field: { width: 116, maxWidth: '100%' },
  input: {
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
});
