import { useLargeText } from '../useLargeText';
import { MarketAddress } from '../MarketAddress';
import { memo, useCallback, useLayoutEffect, useRef, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import type { Locale, ShopCategory, ShopProduct } from '../../api';
import type { Dictionary } from '../../i18n';
import { errorText } from '../../errors';
import {
  basketCount,
  inBasket,
  type Basket,
  emptyMarketSelection,
  marketCategories,
  marketText,
} from '../../shop';
import { Button, Chip, colors, ErrorText, MarketRootMark, Pressable } from '../../ui';
import { MarketFilters } from '../MarketFilters';
import { marketSummary, marketWords } from '../marketWords';
import {
  catalogResults,
  type CatalogProduct,
  priceRange,
  priceSelection,
  type Filters,
  type StockItem,
} from './catalog';
import { FilterScreen } from './FilterScreen';
import type { MarketChoices } from './useMarketStock';
import { Heart, ProductCard, ProductPhoto } from './ProductCard';
import { themedStyles, useTheme } from '../../theme';

export const initialCatalog = {
  query: '',
  category: null as ShopCategory | null,
  filters: emptyMarketSelection as Filters,
  priceBounds: undefined as ReturnType<typeof priceRange>,
  savedOnly: false,
  all: false,
};
type CatalogState = typeof initialCatalog;

type CatalogProps = {
  /** The way to the orders, shown on the Market home only. */
  orders?: React.ReactNode;
  onMore?: () => void;
  blocked?: boolean;
  items: StockItem[];
  /** What the whole catalogue has; without it, what the loaded products have. */
  choices?: MarketChoices;
  /** Every match on the server, not only the loaded ones. */
  total?: number;
  countMatches?: (filters: Filters, signal: AbortSignal) => Promise<number>;
  busy: boolean;
  failure: unknown;
  t: Dictionary;
  locale: Locale;
  state: CatalogState;
  onChange: (state: CatalogState) => void;
  basket: Basket;
  saved: string[];
  onSave: (id: string) => void;
  onToggle: (id: string) => void;
  onOpen: (product: ShopProduct) => void;
  onBack: () => void;
  onCart: () => void;
  onRetry: () => void;
};

const CatalogCard = memo(function CatalogCard({
  product,
  selected,
  saved,
  expanded,
  showSalon,
  t,
  locale,
  actions,
}: Pick<CatalogProps, 't' | 'locale'> & {
  product: CatalogProduct;
  selected: boolean;
  saved: boolean;
  expanded: boolean;
  showSalon: boolean;
  actions: { current: Pick<CatalogProps, 'onOpen' | 'onSave' | 'onToggle'> };
}) {
  useTheme();
  return (
    <ProductCard
      product={product}
      t={t}
      locale={locale}
      expanded={expanded}
      showSalon={showSalon}
      saved={saved}
      selected={selected}
      onOpen={() => actions.current.onOpen(product)}
      onSave={() => actions.current.onSave(product.id)}
      onToggle={(id) => actions.current.onToggle(id)}
    />
  );
});

export function BagIcon() {
  return (
    <View style={styles.bag}>
      <View style={styles.loop} />
    </View>
  );
}

export function MarketCatalog(props: CatalogProps) {
  const { t, locale, items, choices, state, basket, saved, busy, failure } = props;
  const { category, query, savedOnly } = state;
  // Server search temporarily empties the list and may return just one price.
  // Keep the slider's original limits so even a single out-of-range offer stays excluded.
  const range = useMemo(() => {
    const current = choices ? choices.range : priceRange(items);
    const bounds = state.priceBounds;
    if (!bounds || (state.filters.min == null && state.filters.max == null)) return current;
    if (!current)
      return items.every((row) => row.offers.every((offer) => offer.currency === bounds.currency))
        ? bounds
        : undefined;
    if (current.currency !== bounds.currency) return current;
    return {
      ...current,
      min: Math.min(bounds.min, current.min),
      max: Math.max(bounds.max, current.max),
    };
  }, [items, choices, state.priceBounds, state.filters]);
  const filters = useMemo(() => priceSelection(state.filters, range), [state.filters, range]);
  const words = marketWords[locale],
    labels = marketText[locale];
  const count = basketCount(basket);
  const [editing, setEditing] = useState(false);
  const large = useLargeText();
  const availableWidth = Math.min(640, useWindowDimensions().width) - 32;
  const cardWidth = large ? availableWidth : (availableWidth - 10) / 2;
  const categories = useMemo(
    () => choices?.categories ?? marketCategories(items),
    [choices, items],
  );
  const brands = useMemo(
    () =>
      [
        ...new Set(choices?.brands ?? items.flatMap((item) => (item.brand ? [item.brand] : []))),
      ].sort((a, b) => a.localeCompare(b, locale)),
    [choices, items, locale],
  );
  const salons = useMemo(
    () =>
      choices?.salons ??
      new Map(
        items.flatMap((item) => item.offers.map(({ salon }) => [salon.slug, salon.name] as const)),
      ),
    [choices, items],
  );
  // One salon needs no repeating under every product. Pages still to load can bring another one.
  const showSalon = salons.size > 1 || (!choices && !!props.onMore);
  const savedIds = useMemo(() => new Set(saved), [saved]);
  // All offers of a grouped card share the same saved id. Keep the grouped
  // objects stable when a heart removes a card from the saved list.
  const results = useMemo(
    // The server searches: it also matches EANs and variant codes absent from the card title.
    () => catalogResults(items, filters, category, '', locale),
    [items, filters, category, locale],
  );
  const visible = useMemo(
    () => (savedOnly ? results.filter((item) => savedIds.has(item.id)) : results),
    [results, savedOnly, savedIds],
  );
  const hasFilters = !!(
    filters.brand ||
    filters.salon ||
    filters.available ||
    filters.min != null ||
    filters.max != null
  );
  const filtered = !!(category || query.trim() || hasFilters);
  const home = !filtered && !savedOnly && !state.all && !filters.price;
  const update = (patch: Partial<CatalogState>) => props.onChange({ ...state, ...patch });
  const reset = () => props.onChange(initialCatalog);
  const controls = {
    locale,
    brands,
    salons,
    all: t.shop.all,
    selection: filters,
    onChange: useCallback(
      (filters: Filters) => props.onChange({ ...state, filters }),
      [props.onChange, state],
    ),
  };
  // The parent recreates its handlers on every render. Keep card actions current
  // without invalidating unrelated cards on a cart or heart change.
  const actions = useRef(props);
  useLayoutEffect(() => {
    actions.current = props;
  });
  const featuredCount = home ? Math.min(6, visible.length) : 0;
  const data = useMemo(
    () => (featuredCount ? visible.slice(featuredCount) : visible),
    [visible, featuredCount],
  );
  if (editing)
    return (
      <FilterScreen
        locale={locale}
        selection={filters}
        t={t}
        range={range}
        count={(draft) => {
          const matches = catalogResults(items, draft, category, '', locale);
          return savedOnly
            ? matches.filter((item) => savedIds.has(item.id)).length
            : matches.length;
        }}
        countMatches={savedOnly ? undefined : props.countMatches}
        onBack={() => setEditing(false)}
        onChange={(draft) => {
          update({ filters: draft, priceBounds: range, all: true });
          setEditing(false);
        }}
      />
    );
  const featured = home ? visible.slice(0, 6) : [];
  const photoFor = (c: ShopCategory) =>
    items.find((item) => item.category === c && item.photoId)?.photoId;
  const hero = category && photoFor(category);
  const card = (item: CatalogProduct) => (
    <CatalogCard
      product={item}
      expanded={large || visible.length === 1}
      showSalon={showSalon}
      t={t}
      locale={locale}
      actions={actions}
      selected={
        (item.offerCount ?? item.offers.length) === 1 &&
        !!item.offers[0] &&
        inBasket(basket, item.offers[0])
      }
      saved={savedIds.has(item.id)}
    />
  );
  // A row that already fits should leave horizontal swipes to the tab pager.
  const rail = (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {featured.map((item) => (
        <View key={item.id} style={{ width: cardWidth }}>
          {card(item)}
        </View>
      ))}
    </View>
  );
  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.screen}
      data={data}
      keyExtractor={(item) => item.id}
      key={large ? 'list' : 'grid'}
      numColumns={large ? 1 : 2}
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      windowSize={5}
      columnWrapperStyle={large ? undefined : styles.row}
      keyboardShouldPersistTaps="handled"
      renderItem={({ item }) => (
        <View style={[{ width: cardWidth }, large && { paddingTop: GAP }]}>{card(item)}</View>
      )}
      ListFooterComponent={
        props.onMore ? (
          <View style={{ paddingTop: GAP }}>
            <Button kind="secondary" label={t.shop.more} onPress={props.onMore} />
          </View>
        ) : undefined
      }
      ListHeaderComponent={
        <View style={{ gap: 14 }}>
          <View style={[styles.top, category && styles.hero]}>
            {!!hero && (
              <View style={styles.heroPhoto}>
                <ProductPhoto id={hero} />
              </View>
            )}
            <View style={[styles.line, styles.heading, home && { paddingLeft: 16 }]}>
              {category ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t.shop.backToShop}
                  onPress={reset}
                  style={styles.target}
                >
                  <Text style={{ color: colors.white, fontSize: 26 }}>‹</Text>
                </Pressable>
              ) : home ? (
                <MarketRootMark back={props.onBack} />
              ) : (
                <Button label="‹" kind="link" a11yLabel={t.shop.backToShop} onPress={reset} />
              )}
              <Text
                role="heading"
                aria-level={1}
                style={[styles.title, category && { color: colors.white }]}
              >
                {category ? t.shop.categories[category] : savedOnly ? words.saved : labels.title}
              </Text>
            </View>
          </View>
          {home && props.orders}
          <MarketAddress locale={locale} t={t} />
          <View style={[styles.search, large && { flexWrap: 'wrap' }]}>
            <View style={styles.lens}>
              <View style={styles.handle} />
            </View>
            <TextInput
              accessibilityLabel={t.shop.search}
              placeholder={t.catalog.searchGo}
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={(query) => update({ query })}
              autoCorrect={false}
              maxLength={120}
              inputMode="search"
              style={[styles.input, large && { flexBasis: '80%' }]}
            />
            <Heart
              active={savedOnly}
              label={words.saved}
              onPress={() => props.onChange({ ...initialCatalog, savedOnly: !savedOnly })}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={count ? labels.cart + ', ' + count : labels.cart}
              onPress={props.onCart}
              style={styles.cart}
            >
              <BagIcon />
              {count > 0 && (
                <View style={[styles.badge, large && { position: 'relative', top: 0 }]}>
                  <Text style={styles.badgeText}>{count}</Text>
                </View>
              )}
            </Pressable>
          </View>
          {!!categories.length && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              accessibilityLabel={t.shop.categoriesLabel}
              contentContainerStyle={{ gap: home ? 4 : 5 }}
            >
              {[null, ...categories].map((c) => {
                const label = c ? t.shop.categories[c] : t.shop.all;
                const choose = () => update({ category: c === category ? null : c, all: true });
                if (!home)
                  return (
                    <Chip
                      key={c ?? 'all'}
                      tight
                      label={label}
                      pressed={category === c}
                      onPress={choose}
                    />
                  );
                const photo = c && photoFor(c);
                return (
                  <Pressable
                    key={c ?? 'all'}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    aria-pressed={false}
                    onPress={choose}
                    style={[styles.collection, large && { maxWidth: availableWidth }]}
                  >
                    <View style={[styles.circle, !c && { backgroundColor: colors.accent }]}>
                      {photo ? (
                        <ProductPhoto id={photo} />
                      ) : c ? (
                        <Text allowFontScaling={false} style={styles.letter}>
                          {label.charAt(0)}
                        </Text>
                      ) : (
                        <View style={styles.squares}>
                          {[0, 1, 2, 3].map((i) => (
                            <View key={i} style={styles.square} />
                          ))}
                        </View>
                      )}
                    </View>
                    <Text style={styles.collectionLabel}>{label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {(items.length > 0 || brands.length > 0 || hasFilters || !!filters.price) && (
            <View style={{ gap: 10 }}>
              {!home && (
                <MarketFilters {...controls}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={words.filters}
                    onPress={() => setEditing(true)}
                    style={[
                      styles.filters,
                      (filters.min != null || filters.max != null) && {
                        backgroundColor: colors.soft,
                      },
                    ]}
                  >
                    {[20, 14, 8].map((width) => (
                      <View key={width} style={{ height: 2, width, backgroundColor: colors.ink }} />
                    ))}
                  </Pressable>
                  {/* Set on the filter screen. While it is on, it stays visible and removable here. */}
                  {filters.available && (
                    <Chip
                      label={words.available}
                      pressed
                      onPress={() => update({ filters: { ...filters, available: false } })}
                    />
                  )}
                </MarketFilters>
              )}
              {!busy && !failure && visible.length > 0 && (
                <Text aria-live="polite" style={styles.count}>
                  {marketSummary(
                    locale,
                    savedOnly ? visible.length : (props.total ?? visible.length),
                  )}
                </Text>
              )}
            </View>
          )}
          {!!failure && !busy && (
            <View>
              <ErrorText>{errorText(failure, t)}</ErrorText>
              <Button label={t.retry} kind="secondary" onPress={props.onRetry} />
            </View>
          )}
          {busy && (
            <ActivityIndicator
              role="progressbar"
              aria-busy
              accessibilityLabel={t.shop.title}
              color={colors.ink}
            />
          )}
          {!props.blocked && !busy && !failure && !visible.length && !props.onMore && (
            <View style={{ gap: 12 }}>
              <Text role="status" aria-live="polite" style={styles.count}>
                {filtered ? t.shop.noMatch : savedOnly ? words.noSaved : t.shop.empty}
              </Text>
              {(filtered || savedOnly) && (
                <Button
                  kind="secondary"
                  label={filtered ? t.catalog.clearLanguages : t.shop.backToShop}
                  onPress={reset}
                />
              )}
            </View>
          )}
          {featured.length > 0 && (
            <View style={{ gap: 4 }}>
              <View
                style={[
                  styles.line,
                  large && { flexDirection: 'column', alignItems: 'flex-start' },
                ]}
              >
                <Text
                  role="heading"
                  aria-level={2}
                  style={[styles.section, large ? { maxWidth: '100%' } : { flex: 1 }]}
                >
                  {words.recommended}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => update({ all: true })}
                  style={styles.target}
                >
                  <Text style={styles.count}>{t.shop.all} ›</Text>
                </Pressable>
              </View>
              {featured.length > (large ? 1 : 2) ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {rail}
                </ScrollView>
              ) : (
                rail
              )}
            </View>
          )}
        </View>
      }
    />
  );
}

// Inside the rows, never a `gap` of the list: when the end of the drawn area falls between two
// rows, the list finds no row there and draws every product at once.
const GAP = 18;
const styles = themedStyles(() => ({
  page: { flex: 1, backgroundColor: colors.card },
  screen: { padding: 16, paddingBottom: 48 },
  row: { gap: 10, paddingTop: GAP },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  top: { marginHorizontal: -16, marginTop: -16, paddingTop: 6, paddingRight: 12 },
  heading: { minHeight: 44 },
  hero: {
    backgroundColor: colors.catalogHeader,
    minHeight: 122,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroPhoto: { position: 'absolute', right: 0, width: '46%', height: '100%', opacity: 0.25 },
  title: { fontSize: 26, fontWeight: '800', color: colors.ink, flex: 1 },
  section: { fontSize: 20, fontWeight: '800', color: colors.ink },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: colors.ink,
    paddingLeft: 4,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
  },
  lens: { width: 14, height: 14, borderWidth: 1.6, borderRadius: 8, borderColor: colors.plain },
  handle: {
    position: 'absolute',
    width: 7,
    height: 1.6,
    backgroundColor: colors.ink,
    transform: [{ rotate: '45deg' }],
    left: 9,
    top: 11,
  },
  target: { alignItems: 'center', justifyContent: 'center' },
  cart: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  bag: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    borderRadius: 3,
    marginTop: 4,
    borderColor: colors.plain,
  },
  loop: {
    position: 'absolute',
    top: -7,
    left: 3,
    width: 9,
    height: 6,
    borderWidth: 1.5,
    borderColor: colors.plain,
    borderBottomWidth: 0,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: 0,
    borderRadius: 16,
    backgroundColor: colors.accent,
    minWidth: 18,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  badgeText: { fontSize: 12, color: colors.onAccent, fontWeight: '700', textAlign: 'center' },
  collection: {
    minWidth: 70,
    maxWidth: 140,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 5,
  },
  squares: { width: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  square: { width: 9, height: 9, backgroundColor: colors.onAccent },
  circle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.line,
  },
  letter: { color: colors.plain, fontSize: 23, fontWeight: '700' },
  collectionLabel: { fontSize: 14, textAlign: 'center', color: colors.ink },
  filters: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  count: { fontSize: 15, color: colors.muted },
}));
