import { memo, useCallback, useMemo, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  PixelRatio,
} from 'react-native';
import type { BusinessApi, CatalogProduct, Locale } from '../api';
import { matchesProductSearch, parseBarcode } from '../barcode';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { hasSaleStock, visitStockLabel, type VisitSaleProduct } from '../stock';
import { Button, colors, ErrorText } from '../ui';
import { selectableProducts } from './CounterProductList';
import type { SalonChoice } from './SalonsScreen';
import { withNetworkTimeout } from './HistoryScreen';
import { SaleProductRow, SheetHandle } from './SaleProductRow';
import { saleProductsWords } from './saleProductsWords';
import { usedProductsWords } from './usedProductsWords';
import { themedStyles } from '../theme';

const NONE: string[] = [];

/** The sheet sells: one tap adds one piece and the sheet stays open for the next product. */
export type ProductSale = {
  /** Pieces of the product added since the sheet was opened. */
  added: (id: string) => number;
  onSell: (id: string, onSold?: () => void) => void;
};

export function ProductPickerSheet({
  locale,
  api,
  salon,
  t,
  products: source,
  usedIds = NONE,
  editable = false,
  sale,
  busy,
  error,
  money,
  onClose,
  onAdd,
}: {
  locale: Locale;
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  products: VisitSaleProduct[];
  usedIds?: string[];
  /** The products marked before can be taken off here too. */
  editable?: boolean;
  sale?: ProductSale;
  busy: boolean;
  error: string;
  money: (price: number) => string;
  onClose: () => void;
  onAdd?: (ids: string[], removed?: string[]) => void;
}) {
  const products = useMemo(() => selectableProducts(source), [source]);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<string[]>(editable ? usedIds : NONE);
  const toggle = useCallback((id: string) => {
    setSelection((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }, []);
  const [cards, setCards] = useState<Record<string, CatalogProduct>>({});
  const [cardFailure, setCardFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const selling = !!sale;
  // Marking keeps the sheet until the choice is saved. A sale goes on after the sheet is closed.
  const locked = busy && !selling;
  useEffect(() => {
    // Sale rows read their own card when shown, so a long list does not request every card.
    if (selling) return;
    let active = true;
    const ids = [
      ...new Set(
        products.flatMap((product) => (product.catalogProductId ? [product.catalogProductId] : [])),
      ),
    ];
    async function readCards() {
      setCardFailure('');
      for (let start = 0; active && start < ids.length; start += 6) {
        const batch = await Promise.allSettled(
          ids
            .slice(start, start + 6)
            .map((id) => withNetworkTimeout(api.catalogCard(salon.orgId, salon.locationId, id))),
        );
        if (!active) return;
        const loaded: Record<string, CatalogProduct> = {};
        for (const [index, result] of batch.entries()) {
          if (result.status === 'rejected') {
            setCardFailure(errorText(result.reason, t) || t.error.network);
            continue;
          }
          const card = result.value;
          if (
            card?.id !== ids[start + index] ||
            (card.brand != null && typeof card.brand !== 'string') ||
            (card.photoId != null && typeof card.photoId !== 'string')
          ) {
            setCardFailure(t.error.network);
            continue;
          }
          loaded[card.id] = card;
        }
        setCards((current) => ({ ...current, ...loaded }));
      }
    }
    void readCards();
    return () => {
      active = false;
    };
  }, [api, salon.orgId, salon.locationId, products, t, attempt, selling]);
  const needle = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => {
    if (!needle) return products;
    if (selling) return products.filter((product) => matchesProductSearch(product, needle));
    return products.filter((product) => {
      const card = cards[product.catalogProductId ?? ''];
      return (
        matchesProductSearch(product, needle) ||
        (card &&
          matchesProductSearch({ name: card.brand ?? '', barcode: card.ean ?? null }, needle))
      );
    });
  }, [products, needle, cards, selling]);
  const used = useMemo(() => new Set(usedIds), [usedIds]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const available = useMemo(() => new Set(products.map((product) => product.id)), [products]);
  const pending = selection.filter((id) => available.has(id) && !used.has(id));
  const removed = editable ? usedIds.filter((id) => available.has(id) && !selected.has(id)) : NONE;
  const chosen = editable ? selection.filter((id) => available.has(id)) : pending;
  const unchanged = pending.length + removed.length === 0;
  const fontScale = PixelRatio.getFontScale();
  const [largeInput, setLargeInput] = useState(false);
  const showLabel = fontScale >= 1.5 || largeInput;
  const words = usedProductsWords[locale];
  const sell = saleProductsWords[locale];
  const [submitted, setSubmitted] = useState(false);
  const code = sale && parseBarcode(query);
  const found = code ? products.find((product) => product.barcode === code) : undefined;
  const soldOut = found && !hasSaleStock(found.stockQuantity, found.reserved);
  const codeError = submitted && soldOut ? t.products.outOfStock : '';
  /** Enter after a typed or scanned barcode sells one piece of exactly that product. */
  const sellByCode = () => {
    if (!sale || busy || !found) return;
    if (soldOut) return setSubmitted(true);
    setSubmitted(false);
    sale.onSell(found.id, () => setQuery((current) => (current === query ? '' : current)));
  };
  const done = fill(words.done, { n: String(chosen.length) });
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!locked) onClose();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        {sale ? (
          <Pressable
            accessible={false}
            focusable={false}
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View
          style={[styles.sheet, sale && styles.saleSheet]}
          testID={sale ? 'sale-picker' : undefined}
          accessibilityViewIsModal
        >
          {sale ? <SheetHandle onClose={onClose} /> : null}
          <View style={styles.row}>
            <Text role="heading" style={[styles.title, sale && styles.saleTitle]}>
              {sale ? sell.title : words.title}
            </Text>
            <Button
              kind="link"
              label="×"
              a11yLabel={t.visit.close}
              disabled={locked}
              onPress={onClose}
            />
          </View>
          {showLabel && <Text style={styles.detail}>{words.search}</Text>}
          <TextInput
            onLayout={(e) => setLargeInput(e.nativeEvent.layout.height > 50)}
            value={query}
            onChangeText={(text) => {
              setSubmitted(false);
              setQuery(text);
            }}
            accessibilityLabel={words.search}
            placeholder={showLabel ? undefined : words.search}
            placeholderTextColor={sale ? colors.placeholder : undefined}
            style={[styles.search, sale && styles.saleSearch, !!codeError && styles.invalid]}
            autoCorrect={false}
            submitBehavior={sale ? 'submit' : undefined}
            onSubmitEditing={sale ? sellByCode : undefined}
          />
          {sale && (codeError || error) ? <ErrorText>{codeError || error}</ErrorText> : null}
          {cardFailure ? (
            <View>
              <ErrorText>{cardFailure}</ErrorText>
              <Button kind="link" label={t.day.refresh} onPress={() => setAttempt((n) => n + 1)} />
            </View>
          ) : null}
          <FlatList
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={5}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            data={matches}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text role="status" accessibilityLiveRegion="polite" style={styles.detail}>
                {t.products.searchNone}
              </Text>
            }
            renderItem={({ item }) => {
              if (sale)
                return (
                  <SaleProductRow
                    api={api}
                    salon={salon}
                    t={t}
                    words={sell}
                    product={item}
                    price={money(item.priceGrosze)}
                    added={sale.added(item.id)}
                    busy={busy}
                    onSell={sale.onSell}
                  />
                );
              const saved = !editable && used.has(item.id);
              return (
                <UsedProductRow
                  api={api}
                  item={item}
                  card={cards[item.catalogProductId ?? '']}
                  labels={t.products}
                  money={money}
                  checked={saved || selected.has(item.id)}
                  disabled={busy || saved}
                  onToggle={toggle}
                />
              );
            }}
          />
          {sale ? null : (
            <>
              {error ? <ErrorText>{error}</ErrorText> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={done}
                accessibilityState={{ busy, disabled: busy || unchanged }}
                aria-disabled={busy || unchanged}
                disabled={busy || unchanged}
                style={[styles.submit, (busy || unchanged) && styles.disabled]}
                onPress={() => (editable ? onAdd?.(pending, removed) : onAdd?.(pending))}
              >
                <Text style={styles.submitLabel}>{done}</Text>
              </Pressable>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// A selection or a batch of catalogue cards only changes a few visible rows.
const UsedProductRow = memo(function UsedProductRow({
  api,
  item,
  card,
  labels,
  money,
  checked,
  disabled,
  onToggle,
}: {
  api: BusinessApi;
  item: VisitSaleProduct;
  card: CatalogProduct | undefined;
  labels: Dictionary['products'];
  money: (price: number) => string;
  checked: boolean;
  disabled: boolean;
  onToggle: (id: string) => void;
}) {
  const stock = visitStockLabel(item, labels) || labels.stocktakeWasNone;
  const details = [card?.brand, money(item.priceGrosze), stock].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={item.name}
      accessibilityHint={details}
      accessibilityState={{ checked, disabled }}
      aria-checked={checked}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={() => onToggle(item.id)}
      style={styles.item}
    >
      {card?.photoId ? (
        <Image
          accessible={false}
          style={styles.photo}
          source={{
            uri: api.absoluteUrl('/v1/public/photos/' + encodeURIComponent(card.photoId)),
          }}
        />
      ) : null}
      <View style={styles.description}>
        <Text style={styles.name}>{item.name}</Text>
        <Text style={styles.detail}>{details}</Text>
      </View>
      <View style={[styles.check, checked && styles.checked]}>
        <Text style={styles.tick}>{checked ? '✓' : ''}</Text>
      </View>
    </Pressable>
  );
});

const styles = themedStyles(() => ({
  submit: {
    backgroundColor: colors.accent,
    borderRadius: 28,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  submitLabel: { color: colors.onAccent, fontWeight: '700', fontSize: 16 },
  disabled: { opacity: 0.6 },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    height: '85%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    paddingBottom: 32,
    gap: 10,
  },
  saleSheet: {
    paddingTop: 0,
    paddingBottom: 16,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  saleTitle: { fontSize: 21 },
  saleSearch: { minHeight: 48, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14 },
  invalid: { borderColor: colors.danger },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 19, fontWeight: '700', color: colors.ink },
  search: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: colors.background,
    fontSize: 16,
    padding: 10,
    color: colors.ink,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  description: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, color: colors.ink, fontWeight: '600' },
  detail: { fontSize: 14, color: colors.muted },
  photo: { width: 40, height: 40, borderRadius: 8 },
  check: {
    minWidth: 24,
    minHeight: 24,
    borderWidth: 1,
    borderColor: colors.muted,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.accent },
  tick: { color: 'white' },
}));
