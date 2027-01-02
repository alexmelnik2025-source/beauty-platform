import { useMemo, useState, type ReactNode } from 'react';
import { PixelRatio, StyleSheet, Text, TextInput, View } from 'react-native';
import type { BusinessApi, CounterProduct, Locale } from '../api';
import { matchesProductSearch } from '../barcode';
import { visitMoney } from '../checkout';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors } from '../ui';
import { counterSaleWords } from './counterSaleWords';
import { ProductPhoto } from './SaleProductRow';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const PAGE = 40;

export function selectableProducts<T extends Pick<CounterProduct, 'id' | 'name' | 'priceGrosze'>>(
  source: readonly T[],
): readonly T[] {
  if (!Array.isArray(source)) return [];
  const seen = new Set<string>();
  const valid = source.filter((product: T) => {
    if (
      typeof product?.id !== 'string' ||
      !product.id.trim() ||
      seen.has(product.id) ||
      typeof product.name !== 'string' ||
      !product.name.trim() ||
      !Number.isSafeInteger(product.priceGrosze) ||
      product.priceGrosze < 0
    )
      return false;
    seen.add(product.id);
    return true;
  });
  return valid.length === source.length ? source : valid;
}

/** The products that can be sold, with a search by name or barcode. */
export function CounterProductList({
  api,
  t,
  locale,
  salon,
  products: source,
  control,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  products: readonly CounterProduct[];
  /** The buttons at the end of a row. */
  control?: (product: CounterProduct) => ReactNode;
}) {
  const w = counterSaleWords[locale];
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const products = useMemo(() => selectableProducts(source), [source]);
  const showLabel = PixelRatio.getFontScale() >= 1.5;
  if (products.length === 0)
    return (
      <Text accessibilityLiveRegion="polite" style={saleStyles.muted}>
        {w.noProducts}
      </Text>
    );
  const found = products.filter((product) => matchesProductSearch(product, search));
  return (
    <>
      {showLabel && <Text style={saleStyles.muted}>{w.search}</Text>}
      <TextInput
        accessibilityLabel={w.search}
        placeholder={showLabel ? undefined : w.search}
        placeholderTextColor={colors.placeholder}
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          setLimit(PAGE);
        }}
        autoCorrect={false}
        style={saleStyles.input}
      />
      {found.length === 0 ? (
        <Text accessibilityLiveRegion="polite" style={saleStyles.muted}>
          {w.notFound}
        </Text>
      ) : (
        <Card>
          {found.slice(0, limit).map((product, index) => (
            <View
              key={product.id}
              testID="counter-product"
              style={[styles.row, index > 0 && saleStyles.divided]}
            >
              <ProductPhoto api={api} salon={salon} cardId={product.catalogProductId} large />
              <View style={styles.text}>
                <Text style={saleStyles.bold}>{product.name}</Text>
                <Text style={saleStyles.muted}>
                  {[
                    visitMoney(product.priceGrosze, salon.currency, locale, true),
                    typeof product.available !== 'number'
                      ? ''
                      : product.available > 0
                        ? fill(w.left, { n: String(product.available) })
                        : w.none,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              {control?.(product)}
            </View>
          ))}
          {found.length > limit ? (
            <Button kind="link" label={t.navigation.more} onPress={() => setLimit(limit + PAGE)} />
          ) : null}
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 110, minWidth: 0, gap: 2 },
});

export const saleStyles = themedStyles(() => ({
  screen: { flexGrow: 1, padding: 16, gap: 12, backgroundColor: colors.background },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  bold: { fontSize: 16, fontWeight: '700', color: colors.ink, maxWidth: '100%' },
  muted: { fontSize: 15, color: colors.muted, maxWidth: '100%' },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 8 },
}));
