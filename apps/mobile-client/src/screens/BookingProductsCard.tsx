import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import type { Locale } from '../api';
import { remaining, type BookingProduct, type BookingProducts } from '../bookingProducts';
import { errorText } from '../errors';
import { withTax } from '../clientTax';
import { formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { cartText } from '../shop';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { bookingProductsWords } from './bookingProductsWords';
import { ProductPhoto } from './market/ProductCard';
import { marketWords, productCount } from './marketWords';
import { visitProductsWords } from './visitProductsWords';
import { accentFill, themedStyles, useBranded } from '../theme';

type Props = {
  /** A salon in the USA that adds sales tax on products. */
  taxed?: boolean;
  items: BookingProducts | null;
  failure: { cause: unknown } | null;
  retry: () => void;
  t: Dictionary;
  locale: Locale;
  selected: string[];
  disabled: boolean;
  change: (product: BookingProduct, direction: 1 | -1) => void;
};

function Lens() {
  const styles = useBranded(sheet);
  return (
    <View style={styles.lens}>
      <View style={styles.stem} />
    </View>
  );
}

export function BookingProductsCard(props: Props) {
  const styles = useBranded(sheet);
  const { items, failure, retry, t, locale, disabled } = props;
  const words = bookingProductsWords[locale];
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.title}>
        {words.heading}
      </Text>
      <Text style={styles.muted}>{words.hint}</Text>
      {failure && (
        <>
          <ErrorText>{errorText(failure.cause, t)}</ErrorText>
          <Button kind="secondary" label={t.retry} disabled={disabled} onPress={retry} />
        </>
      )}
      {items && <Selection {...props} items={items} />}
    </Card>
  );
}

function productName(p: BookingProduct, locale: Locale) {
  return (typeof p.name === 'string' && p.name.trim()) || marketWords[locale].one;
}

function productLabel(p: BookingProduct, locale: Locale) {
  const name = productName(p, locale);
  const variant = typeof p.variantLabel === 'string' && p.variantLabel.trim();
  return variant && name !== variant && !name.endsWith(' ' + variant)
    ? name + ' · ' + variant
    : name;
}

function identifiedProducts(products: BookingProduct[]): BookingProduct[] {
  return Array.isArray(products)
    ? products.filter((p) => typeof p?.id === 'string' && p.id.trim())
    : [];
}

function validPrice(amount: number) {
  return Number.isSafeInteger(amount) && amount >= 0;
}

function Selection({
  items: catalog,
  locale,
  t,
  selected,
  disabled,
  change,
  taxed,
}: Props & { items: BookingProducts }) {
  const styles = useBranded(sheet);
  const items = {
    currency: catalog.currency,
    previous: identifiedProducts(catalog.previous),
    other: identifiedProducts(catalog.other),
  };
  const [open, setOpen] = useState(false);
  const words = bookingProductsWords[locale];
  const money = (amount: number) =>
    validPrice(amount) ? withTax(formatPrice(amount, items.currency, locale), taxed, locale) : '—';
  const quantities = new Map<string, number>();
  for (const id of selected) quantities.set(id, (quantities.get(id) ?? 0) + 1);
  const extra = items.other.filter((p) => quantities.has(p.id));
  const prices = new Map([...items.previous, ...extra].map((p) => [p.id, p.priceGrosze]));
  const total = selected.reduce((sum, id) => {
    const price = prices.get(id);
    return price != null && validPrice(price) ? sum + price : NaN;
  }, 0);
  const summary = (
    <View style={styles.summary} accessibilityLiveRegion="polite">
      <Text style={styles.priceMuted}>{productCount(locale, selected.length)}</Text>
      <Text style={styles.total}>{fill(words.after, { amount: money(total) })}</Text>
    </View>
  );

  function stockNotice(p: BookingProduct) {
    return remaining(p) <= 0 ? <Text style={styles.muted}>{t.shop.soldOut}</Text> : null;
  }

  function counter(p: BookingProduct, tile = false) {
    const quantity = quantities.get(p.id) ?? 0;
    const full =
      quantity >= remaining(p) ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      !validPrice(p.priceGrosze);
    const label = productLabel(p, locale);
    return (
      <View style={[styles.counter, !!quantity && styles.selected, tile && styles.tileCounter]}>
        {quantity > 0 && (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={cartText[locale].decrease + ': ' + label}
              disabled={disabled}
              onPress={() => change(p, -1)}
              style={styles.center}
            >
              <Text allowFontScaling={false} style={styles.sign}>
                −
              </Text>
            </Pressable>
            <Text adjustsFontSizeToFit numberOfLines={1} style={styles.quantity}>
              {quantity}
            </Text>
          </>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.visitProducts.reserve + ': ' + label}
          disabled={disabled || full}
          onPress={() => change(p, 1)}
          style={[styles.center, !quantity && styles.full, full && styles.dim]}
        >
          <Text allowFontScaling={false} style={[styles.sign, !quantity && styles.dark]}>
            +
          </Text>
        </Pressable>
      </View>
    );
  }

  function rows(label: string, products: BookingProduct[]) {
    if (!products.length) return null;
    return (
      <View>
        <Text role="heading" aria-level={3} style={styles.subtitle}>
          {label}
        </Text>
        {products.map((p, index) => (
          <View
            key={p.id}
            role="group"
            accessibilityLabel={productLabel(p, locale)}
            style={[styles.row, index > 0 && styles.divider]}
          >
            <View style={styles.photo}>
              <ProductPhoto id={p.photoId} />
            </View>
            <View style={styles.details}>
              <Text style={styles.name}>{productLabel(p, locale)}</Text>
              <Text style={styles.price}>{money(p.priceGrosze)}</Text>
              {stockNotice(p)}
            </View>
            {counter(p)}
          </View>
        ))}
      </View>
    );
  }

  function tile(p: BookingProduct, columns: number) {
    const title = productName(p, locale);
    const volume = title.match(/(?:^|[\s·,(-]+)(\d+(?:[.,]\d+)?)\s*(ml|мл)\)?$/i);
    const name = volume?.index ? title.slice(0, volume.index).trim() : title;
    const details = [p.brand, volume?.index ? `${volume[1]}\u00a0${volume[2]}` : p.variantLabel]
      .filter(Boolean)
      .join(' · ');
    return (
      <View style={[styles.cell, { width: columns === 1 ? '100%' : '50%' }]}>
        <View style={styles.tile}>
          <View style={styles.image}>
            <ProductPhoto id={p.photoId} name={title} />
          </View>
          <Text accessibilityLabel={productLabel(p, locale)} style={styles.tileName}>
            {name}
          </Text>
          {!!details && <Text style={styles.brand}>{details}</Text>}
          <Text style={styles.tilePrice}>{money(p.priceGrosze)}</Text>
          {stockNotice(p)}
          {counter(p, true)}
        </View>
      </View>
    );
  }

  return (
    <>
      {rows(words.previous, items.previous)}
      {!!extra.length && (
        <View style={items.previous.length ? styles.divider : undefined}>
          {rows(words.more, extra)}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={words.buyMore}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[styles.search, styles.buyMore]}
      >
        <Lens />
        <Text style={styles.buyLabel}>{words.buyMore}</Text>
      </Pressable>
      {!!selected.length && summary}
      {open && (
        <ProductPicker
          items={items}
          locale={locale}
          close={() => setOpen(false)}
          summary={summary}
          previous={(products) => rows(words.previous, products)}
          tile={tile}
        />
      )}
    </>
  );
}

function ProductPicker({
  items,
  locale,
  close,
  summary,
  previous,
  tile,
}: {
  items: BookingProducts;
  locale: Locale;
  close: () => void;
  summary: ReactNode;
  previous: (products: BookingProduct[]) => ReactNode;
  tile: (product: BookingProduct, columns: number) => React.ReactElement;
}) {
  const styles = useBranded(sheet);
  const { width, fontScale } = useWindowDimensions();
  const columns = width < 360 || fontScale > 1.3 ? 1 : 2;
  const labels = bookingProductsWords[locale];
  const words = visitProductsWords[locale];
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const search = query.trim().toLocaleLowerCase(locale);
  const matches = (p: BookingProduct) =>
    !search ||
    [productLabel(p, locale), p.brand].some(
      (value) => typeof value === 'string' && value.toLocaleLowerCase(locale).includes(search),
    );
  const used = items.previous.filter(matches);
  const other = items.other.filter(matches);
  return (
    <Modal transparent onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={styles.sheet}
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          testID="booking-product-picker"
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text role="heading" style={[styles.pickerTitle, { flex: 1 }]}>
              {labels.heading}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={words.close}
              onPress={close}
              style={styles.center}
            >
              <Text allowFontScaling={false} style={styles.close}>
                ×
              </Text>
            </Pressable>
          </View>
          <View style={[styles.search, styles.searchInput, focused && styles.focus]}>
            <Lens />
            <TextInput
              ref={input}
              accessibilityLabel={words.search}
              placeholder={words.search}
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoCorrect={false}
              returnKeyType="search"
              style={styles.input}
            />
            {query.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={words.clear}
                onPress={() => {
                  setQuery('');
                  input.current?.focus();
                }}
                style={styles.center}
              >
                <Text style={styles.title}>×</Text>
              </Pressable>
            )}
          </View>
          <FlatList
            key={columns + '-' + search}
            keyboardShouldPersistTaps="handled"
            numColumns={columns}
            style={{ flex: 1 }}
            contentContainerStyle={styles.grid}
            data={other}
            keyExtractor={(p) => p.id}
            ListHeaderComponent={
              <View style={styles.gridHeader}>
                {previous(used)}
                {!!other.length && (
                  <Text role="heading" aria-level={3} style={styles.subtitle}>
                    {labels.all}
                  </Text>
                )}
              </View>
            }
            ListEmptyComponent={
              !used.length ? (
                <Text role="status" style={styles.muted}>
                  {words.noResults}
                </Text>
              ) : undefined
            }
            renderItem={({ item }) => tile(item, columns)}
          />
          {!keyboard && (
            <View style={styles.footer}>
              {summary}
              <Button label={words.done} onPress={close} />
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const sheet = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)' },
  sheet: {
    height: '93%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    gap: 8,
  },
  handle: {
    alignSelf: 'center',
    height: 5,
    width: 40,
    borderRadius: 3,
    backgroundColor: colors.line,
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 14 },
  center: { alignItems: 'center', justifyContent: 'center' },
  close: {
    textAlign: 'center',
    width: 32,
    lineHeight: 32,
    color: colors.plain,
    fontSize: 19,
    backgroundColor: colors.background,
    borderRadius: 16,
    overflow: 'hidden',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 14,
    borderRadius: 14,
    minHeight: 48,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  focus: { backgroundColor: colors.card, borderColor: colors.ink },
  lens: { width: 10, height: 10, borderWidth: 1, borderRadius: 5, borderColor: colors.muted },
  stem: {
    position: 'absolute',
    width: 5,
    height: 1,
    right: -4,
    bottom: -2,
    transform: [{ rotate: '45deg' }],
    backgroundColor: colors.muted,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: colors.ink,
    fontSize: 16,
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  grid: { paddingHorizontal: 14, paddingBottom: 8 },
  cell: { paddingHorizontal: 6, paddingBottom: 12 },
  tile: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    padding: 8,
    gap: 4,
  },
  image: {
    height: 90,
    backgroundColor: colors.photoSurface,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 4,
  },
  counter: {
    width: 44,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.background,
  },
  selected: { ...accentFill(), width: 136 },
  full: { flex: 1 },
  dim: { opacity: 0.45 },
  sign: { fontSize: 22, color: colors.onAccent },
  dark: { color: colors.ink },
  quantity: {
    flex: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '700',
    color: colors.onAccent,
  },
  tileName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  brand: { fontSize: 13, color: colors.muted },
  tilePrice: { fontSize: 16, fontWeight: '700', color: colors.ink, marginTop: 'auto' },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 30,
    borderTopWidth: 1,
    borderColor: colors.line,
    gap: 10,
  },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 6,
  },
  pickerTitle: { fontSize: 22, fontWeight: '700', color: colors.ink },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  subtitle: { fontSize: 14, fontWeight: '700', color: colors.muted, marginTop: 10 },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  priceMuted: { fontSize: 15, color: colors.muted },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  price: { fontSize: 15, color: colors.ink },
  total: { fontSize: 15, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingVertical: 12,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  photo: { width: 44, height: 44 },
  details: { flexGrow: 1, flexShrink: 1, flexBasis: 108, minWidth: 0, gap: 2 },
  buyMore: { marginTop: 8, marginBottom: 8, paddingRight: 12, paddingVertical: 6 },
  buyLabel: { flex: 1, color: colors.muted, fontSize: 16 },
  searchInput: { marginHorizontal: 20 },
  tileCounter: { width: '100%', marginTop: 4 },
  gridHeader: { marginHorizontal: 6, marginBottom: 10 },
}));
