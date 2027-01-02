import { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  PixelRatio,
  Platform,
  Pressable as Backdrop,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { BusinessApi, CounterProduct, Locale } from '../api';
import { matchesProductSearch, parseBarcode } from '../barcode';
import { visitMoney } from '../checkout';
import {
  cartLines,
  cartTotal,
  changeCount,
  mayAdd,
  type Cart,
  type CartLine,
} from '../counterSale';
import { fill, type Dictionary } from '../i18n';
import { byCode } from '../scan';
import { splitVolume } from '../productVolume';
import { saleStockNote, type VisitSaleProduct } from '../stock';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { selectableProducts } from './CounterProductList';
import { counterSaleWords } from './counterSaleWords';
import { ProductScanner } from './ProductScanner';
import { ProductPhoto, SheetHandle } from './SaleProductRow';
import type { SalonChoice } from './SalonsScreen';
import { saleProductsWords } from './saleProductsWords';
import { usedProductsWords } from './usedProductsWords';
import { themedStyles } from '../theme';

/** Pieces put aside for clients are not free to sell. */
function forSale(product: VisitSaleProduct): CounterProduct {
  const { id, name, priceGrosze, barcode, stockQuantity, reserved } = product;
  return {
    id,
    name,
    priceGrosze,
    barcode,
    catalogProductId: product.catalogProductId ?? null,
    available:
      stockQuantity === null
        ? null
        : Math.max(0, Math.floor(stockQuantity - Math.max(0, reserved))),
  };
}

/** "What was sold?": the products and their pieces are chosen here and go on the bill together. */
export function SaleSheet({
  api,
  t,
  locale,
  salon,
  products: source,
  cart,
  onCart,
  busy,
  error,
  onClose,
  onAdd,
  onAdded,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  products: readonly VisitSaleProduct[];
  cart: Cart;
  onCart: (change: (cart: Cart) => Cart) => void;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAdd: (lines: CartLine[]) => void;
  /** A product with a scanned code was added to the shop: read the list again. */
  onAdded?: () => void;
}) {
  const [query, setQuery] = useState('');
  const words = saleProductsWords[locale];
  const counter = counterSaleWords[locale];
  const search = usedProductsWords[locale].search;
  const showLabel = PixelRatio.getFontScale() >= 1.5;
  const products = selectableProducts(source);
  const goods = products.map(forSale);
  const byId = new Map(goods.map((product) => [product.id, product]));
  const lines = cartLines(cart, goods);
  const pieces = new Map(lines.map((line) => [line.product.id, line.quantity]));
  const { amountGrosze } = cartTotal(lines);
  const money = (grosze: number) => visitMoney(grosze, salon.currency, locale, true);
  const needle = query.trim().toLocaleLowerCase();
  const code = parseBarcode(query);
  const found = code ? goods.find((product) => product.barcode === code) : undefined;
  const change = (product: CounterProduct, step: 1 | -1) =>
    onCart((current) => changeCount(current, product, step));
  const close = () => {
    if (!busy) onClose();
  };
  const add = fill(words.addSum, { amount: money(amountGrosze) });
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Backdrop
          accessible={false}
          focusable={false}
          onPress={close}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.sheet} testID="visit-sale-sheet" accessibilityViewIsModal>
          <SheetHandle onClose={close} />
          <View style={styles.head}>
            <Text role="heading" style={styles.title}>
              {words.ask}
            </Text>
            <Button
              kind="link"
              label="×"
              a11yLabel={t.visit.close}
              disabled={busy}
              onPress={onClose}
            />
          </View>
          {showLabel && <Text style={styles.muted}>{search}</Text>}
          <TextInput
            value={query}
            onChangeText={setQuery}
            accessibilityLabel={search}
            placeholder={showLabel ? undefined : search}
            placeholderTextColor={colors.placeholder}
            style={styles.search}
            autoCorrect={false}
            submitBehavior="submit"
            // A scanner ends the barcode with Enter: one piece more of exactly that product.
            onSubmitEditing={() => {
              if (busy || !found || !mayAdd(cart, found)) return;
              change(found, 1);
              setQuery('');
            }}
          />
          <ProductScanner
            t={t}
            locale={locale}
            height={150}
            disabled={busy}
            onScan={(scanned) => {
              const product = byCode(goods, scanned);
              if (!product) return 'unknown';
              if (!mayAdd(cart, product))
                return { text: `${product.name}: ${t.products.outOfStock}`, problem: true };
              change(product, 1);
              return { text: `${product.name}: ${(pieces.get(product.id) ?? 0) + 1}` };
            }}
            add={salon.role !== 'staff' && onAdded ? { api, salon, onSaved: onAdded } : undefined}
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <FlatList
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={5}
            style={styles.list}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            data={needle ? products.filter((p) => matchesProductSearch(p, needle)) : products}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
                {t.products.searchNone}
              </Text>
            }
            renderItem={({ item }) => {
              const product = byId.get(item.id)!;
              const { name, volume } = splitVolume(item.name.trim());
              const count = pieces.get(item.id) ?? 0;
              const stock = saleStockNote(item, { ...words, left: t.products.stockLeft });
              const step = (by: 1 | -1) => (
                <StepButton
                  label={fill(by === 1 ? counter.more : counter.less, { name: item.name })}
                  sign={by === 1 ? '+' : '−'}
                  disabled={busy || (by === 1 && !mayAdd(cart, product))}
                  onPress={() => change(product, by)}
                />
              );
              return (
                <View style={styles.row} testID="sale-product">
                  <ProductPhoto
                    api={api}
                    salon={salon}
                    cardId={item.catalogProductId ?? null}
                    large
                  />
                  <View style={styles.text}>
                    <Text style={styles.name}>{name}</Text>
                    <Text style={styles.muted}>
                      {[volume, money(item.priceGrosze)].filter(Boolean).join(' · ')}
                    </Text>
                    {stock ? <Text style={styles.muted}>{stock}</Text> : null}
                  </View>
                  <View style={styles.steps}>
                    {count > 0 ? (
                      <>
                        {step(-1)}
                        <Text
                          accessibilityLiveRegion="polite"
                          accessibilityLabel={`${item.name}: ${count}`}
                          style={styles.count}
                        >
                          {count}
                        </Text>
                      </>
                    ) : null}
                    {step(1)}
                  </View>
                </View>
              );
            }}
          />
          <Button
            label={lines.length ? add : words.addNone}
            busy={busy}
            disabled={lines.length === 0}
            onPress={() => onAdd(lines)}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A round "+" or "−" big enough for a finger. */
export function StepButton(props: {
  label: string;
  sign: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[styles.step, props.disabled && { opacity: 0.4 }]}
    >
      <Text style={styles.sign}>{props.sign}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 21, fontWeight: '700', color: colors.ink },
  search: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    fontSize: 16,
    paddingHorizontal: 14,
    color: colors.ink,
  },
  list: { flexShrink: 1, minHeight: 120 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  // A long word at a large font moves the buttons below instead of breaking in two.
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 90, minWidth: 'auto', gap: 1 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  steps: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6 },
  step: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sign: { fontSize: 22, color: colors.ink },
  count: { minWidth: 20, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
}));
