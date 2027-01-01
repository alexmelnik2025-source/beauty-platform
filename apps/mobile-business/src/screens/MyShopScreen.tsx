import { screenRead } from '../network';
import { useTabPage } from '../tabPage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, Product, ProductList } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { CounterSaleScreen } from './CounterSaleScreen';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { useOrderCount } from './orderReads';
import { simpleShopWords } from './simpleShopWords';
import { StockToolsSection } from './StockToolsSection';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import { inventoryCache, invalidateSaleStock } from './ProductSalesSection';
import { ProductListSection } from './ProductListSection';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import type { SalonChoice } from './SalonsScreen';

function validProduct(product: Product) {
  if (typeof product?.name !== 'string' || !product.name.trim()) return false;
  return (
    typeof product.id === 'string' &&
    product.id.trim().length > 0 &&
    Number.isSafeInteger(product.priceGrosze) &&
    product.priceGrosze >= 0 &&
    (product.stockQuantity === null ||
      (Number.isSafeInteger(product.stockQuantity) && product.stockQuantity >= 0))
  );
}

function checkedInventory(list: ProductList): ProductList {
  if (
    !Array.isArray(list?.products) ||
    list.products.some((product) => typeof product?.name !== 'string')
  ) {
    throw new Error('Invalid product list');
  }
  if (list.sold30Days == null) return list;
  if (
    !Array.isArray(list.sold30Days) ||
    list.sold30Days.some(
      (sale) => typeof sale?.productId !== 'string' || !Number.isFinite(sale.quantity),
    )
  ) {
    throw new Error('Invalid product sales');
  }
  return list;
}

// A missing sales summary should not hide the catalogue or change the cached response.
function ShopProducts({
  incomplete,
  ...props
}: React.ComponentProps<typeof ProductListSection> & { incomplete: boolean }) {
  const { inventory, t, onReload } = props;
  // Reservations can still be opened when the catalogue rows are incomplete.
  if (incomplete) {
    return (
      <ProductListSection
        {...props}
        inventory={null}
        loadFailed
        header={
          <>
            {props.header}
            {!props.loadFailed && (
              <>
                <ErrorText>{t.error.generic}</ErrorText>
                <Button label={t.retry} onPress={onReload} />
              </>
            )}
          </>
        }
      />
    );
  }
  return (
    <ProductListSection
      {...props}
      inventory={
        inventory && inventory.sold30Days == null ? { ...inventory, sold30Days: [] } : inventory
      }
    />
  );
}

export function MyShopScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  canEdit: boolean;
  timeZone: string;
  mayFindClients: boolean;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const s = t.shop;
  const words = simpleShopWords[props.locale];
  const [tab, setTab] = useState<'products' | 'settings' | 'stock' | 'orders' | 'sale'>('products');
  const [productId, setProductId] = useState<string | null>(null);
  const active = useTabPage(tab !== 'products' || productId !== null);
  const [inventory, setInventory] = useState<ProductList | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const inventoryRevision = useRef(0);
  const updateProducts = (products: Product[]) => {
    inventoryRevision.current++;
    inventoryCache.clear(salon);
    setIncomplete(!products.every(validProduct));
    setInventory((current) => current && { ...current, products });
  };
  const [error, setError] = useState<string | null>(null);
  const orders = useOrderCount(api, salon, active && tab === 'products');
  const pendingRead = useRef<AbortController | null>(null);
  const load = useCallback(
    async function readProducts(force = true) {
      if (force) inventoryCache.clear(salon);
      pendingRead.current?.abort();
      const revision = ++inventoryRevision.current;
      const controller = screenRead(() => {
        if (revision === inventoryRevision.current) void readProducts();
      });
      pendingRead.current = controller;
      setError(null);
      try {
        const list = await inventoryCache.read(
          salon,
          () =>
            api.products(salon.orgId, salon.locationId, controller.signal).then(checkedInventory),
          salon.orgId + '/' + salon.locationId,
          controller.signal,
        );
        if (revision === inventoryRevision.current) {
          const missingFields = !list.products.every(validProduct);
          if (missingFields) inventoryCache.clear(salon);
          setIncomplete(missingFields);
          setInventory(list);
        }
      } catch (cause) {
        if (revision === inventoryRevision.current) {
          setError(errorText(cause, t));
        }
      }
    },
    [api, salon, salon.orgId, salon.locationId, t],
  );

  useEffect(() => {
    if (tab === 'sale') return;
    if (!active) {
      setProductId(null);
      setTab('products');
      return;
    }
    if (tab === 'settings') {
      // The first import can be made in the cabinet while Base is being configured.
      if (!inventoryCache.peek(salon, salon.orgId + '/' + salon.locationId)?.products.length)
        inventoryCache.clear(salon);
      return;
    }
    if (tab === 'orders') return;
    void load(false);
    return () => {
      inventoryRevision.current++;
      pendingRead.current?.abort();
    };
  }, [active, load, tab, salon]);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    // A sale goes back through its own steps.
    if (!active || tab === 'sale') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (productId) setProductId(null);
      else if (tab === 'stock') setTab('settings');
      else if (tab !== 'products') setTab('products');
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack, tab, productId]);

  if (tab === 'orders') return <ShopOrdersScreen {...props} onBack={() => setTab('products')} />;
  if (tab === 'sale') return <CounterSaleScreen {...props} onBack={() => setTab('products')} />;
  if (tab === 'settings')
    return (
      <ShopSettingsScreen
        {...props}
        onBack={() => setTab('products')}
        onStock={() => {
          setError(null);
          setTab('stock');
        }}
        onSynced={() => invalidateSaleStock(salon, false)}
      />
    );
  const problem = error ? (
    <>
      <ErrorText>{error}</ErrorText>
      <Button label={t.retry} onPress={load} />
    </>
  ) : null;
  if (tab === 'stock')
    return (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
      >
        <Back label={words.settings} a11yLabel={s.back} onPress={() => setTab('settings')} />
        <Heading>{words.stock}</Heading>
        {problem}
        {!error && incomplete ? (
          <>
            <ErrorText>{t.error.generic}</ErrorText>
            <Button label={t.retry} onPress={load} />
          </>
        ) : null}
        {inventory && !incomplete ? (
          <StockToolsSection
            api={api}
            t={t}
            locale={props.locale}
            salon={salon}
            inventory={inventory}
            onProductsChanged={updateProducts}
          />
        ) : !error && !incomplete ? (
          <Text role="status" accessibilityLiveRegion="polite">
            {t.loading}
          </Text>
        ) : null}
      </ScrollView>
    );
  const header = (
    <View style={styles.header}>
      {productId ? (
        <Back label={s.title} a11yLabel={s.back} onPress={() => setProductId(null)} />
      ) : (
        <>
          <View style={styles.top}>
            <Heading>{s.title}</Heading>
            <Button
              kind="secondary"
              compact
              label={'⚙ ' + t.navigation.shopSettingsTab}
              a11yLabel={words.settings}
              onPress={() => {
                setError(null);
                setTab('settings');
              }}
            />
          </View>
          <View style={styles.tiles}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={words.sell}
              accessibilityHint={words.sellHint}
              onPress={() => setTab('sale')}
              style={[styles.tile, styles.sell]}
            >
              <Text style={[styles.tileTitle, { color: colors.card }]}>{words.sell}</Text>
              <Text style={[styles.tileHint, { color: colors.card }]}>{words.sellHint}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={orders ? words.hand + ' · ' + orders : words.hand}
              accessibilityHint={words.handHint}
              onPress={() => setTab('orders')}
              style={styles.tile}
            >
              <View style={styles.tileTop}>
                <Text style={styles.tileTitle}>{words.hand}</Text>
                {orders ? (
                  <View style={styles.badge} testID="orders-badge">
                    <Text style={styles.badgeText}>{orders}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.tileHint}>{words.handHint}</Text>
            </Pressable>
          </View>
        </>
      )}
      {problem}
    </View>
  );

  return (
    <ShopProducts
      {...props}
      incomplete={incomplete}
      expandedId={productId}
      onSelect={setProductId}
      inventory={inventory}
      onReload={load}
      loadFailed={error !== null}
      onProductsChanged={updateProducts}
      header={header}
    />
  );
}

function Back({
  label,
  a11yLabel,
  onPress,
}: {
  label: string;
  a11yLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      style={styles.back}
      onPress={onPress}
    >
      <Text style={styles.backText}>‹ {label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { gap: 12 },
  back: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  backText: { fontWeight: '700', fontSize: 16, color: colors.ink },
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  // Side by side on a phone; large letters put the second tile on its own line.
  tile: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 130,
    minWidth: 'auto',
    minHeight: 120,
    padding: 14,
    gap: 12,
    justifyContent: 'space-between',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  sell: { backgroundColor: colors.ink, borderColor: colors.ink },
  tileTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  tileTitle: { fontSize: 19, fontWeight: '700', color: colors.ink },
  tileHint: { fontSize: 14, color: colors.muted },
  badge: {
    minWidth: 28,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: colors.tabActive,
  },
  badgeText: { fontSize: 14, fontWeight: '700', color: colors.card },
});
