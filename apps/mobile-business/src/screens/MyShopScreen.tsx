import { screenRead } from '../network';
import { useTabPage } from '../tabPage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, Product, ProductList } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { CounterSaleScreen } from './CounterSaleScreen';
import { counterSaleWords } from './counterSaleWords';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { reservations } from './ShippingOrderRow';
import { pickupQuantity } from './pickupQuantity';
import { fill } from '../i18n';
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
  const [tab, setTab] = useState<'products' | 'shopSettingsTab' | 'orders' | 'sale'>('products');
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
    if (tab === 'shopSettingsTab') {
      // The first import can be made in the cabinet while Base is being configured.
      if (!inventoryCache.peek(salon, salon.orgId + '/' + salon.locationId)?.products.length)
        inventoryCache.clear(salon);
      return;
    }
    if (tab === 'orders') {
      return () => {
        // This shortcut is only available for nonzero stock reservations.
        // An empty or unfinished order read cannot confirm the badge on return.
        const scope = salon.orgId + '/' + salon.locationId;
        const open = reservations.open.peek(salon, scope);
        if (!open?.orders.length) inventoryCache.clear(salon);
        // Keep the catalogue on a failed refresh, but discard a count contradicted by orders.
        if (open?.orders.length === 0) {
          setInventory((current) => current && { ...current, reserved: [] });
        }
      };
    }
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
      else if (tab === 'orders') setTab('products');
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack, tab, productId]);

  if (tab === 'orders') return <ShopOrdersScreen {...props} onBack={() => setTab('products')} />;
  if (tab === 'sale') return <CounterSaleScreen {...props} onBack={() => setTab('products')} />;
  const pending = pickupQuantity(inventory?.reserved);
  const header = (
    <View style={styles.header}>
      {productId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={s.back}
          style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => setProductId(null)}
        >
          <Text style={styles.pickupLabel}>‹ {s.title}</Text>
        </Pressable>
      ) : (
        <>
          <Heading>{s.title}</Heading>
          <Button label={counterSaleWords[props.locale].title} onPress={() => setTab('sale')} />
          {tab === 'products' && pending > 0 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setTab('orders')}
              style={styles.pickup}
            >
              <Text style={styles.pickupLabel}>
                {t.businessMenu.orders.tabOpen} · {fill(s.pieces, { n: String(pending) })}
              </Text>
            </Pressable>
          )}
          <View style={styles.tabs} accessibilityRole="tablist">
            {(['products', 'shopSettingsTab'] as const).map((item) => (
              <Pressable
                accessibilityLabel={t.navigation[item]}
                key={item}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === item }}
                aria-selected={tab === item}
                onPress={() => {
                  if (item !== tab) {
                    setError(null);
                    setTab(item);
                  }
                }}
                style={[styles.tab, tab === item && styles.tabOn]}
              >
                <Text style={[styles.tabText, tab === item && styles.selectedText]}>
                  {t.navigation[item]}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.retry} onPress={load} />
        </>
      ) : null}
    </View>
  );

  if (tab === 'shopSettingsTab') {
    return (
      <ShopSettingsScreen
        {...props}
        header={header}
        onSynced={() => invalidateSaleStock(salon, false)}
      />
    );
  }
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

const styles = StyleSheet.create({
  header: { gap: 12 },
  pickup: {
    backgroundColor: colors.card,
    borderRadius: 16,
    minHeight: 48,
    padding: 14,
    justifyContent: 'center',
  },
  pickupLabel: { fontWeight: '700', fontSize: 16, color: colors.ink },
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    borderRadius: 28,
    backgroundColor: colors.card,
  },
  tab: {
    flexGrow: 1,
    minWidth: '50%',
    maxWidth: '100%',
    paddingVertical: 6,
    minHeight: 44,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  tabOn: { backgroundColor: colors.ink },
  selectedText: { color: colors.card },
  tabText: {
    textAlign: 'center',
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 13,
    fontWeight: '600',
  },
});
