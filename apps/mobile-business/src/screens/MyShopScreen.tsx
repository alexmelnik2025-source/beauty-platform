import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, Product, ProductList } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { ShopOrdersScreen } from './ShopOrdersScreen';
import { pickupQuantity } from './pickupQuantity';
import { fill } from '../i18n';
import { Button, colors, ErrorText, Heading, Pressable } from '../ui';
import { canSeeBase } from '../baseStatus';
import { ProductListSection } from './ProductListSection';
import { ShopSettingsScreen } from './ShopSettingsScreen';
import type { SalonChoice } from './SalonsScreen';

export function MyShopScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const s = t.shop;
  const [tab, setTab] = useState<'products' | 'shopSettingsTab' | 'orders'>('products');
  const [inventory, setInventory] = useState<ProductList | null>(null);
  const inventoryRevision = useRef(0);
  const updateProducts = (products: Product[]) => {
    inventoryRevision.current++;
    setInventory((current) => current && { ...current, products });
  };
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const revision = ++inventoryRevision.current;
    try {
      const list = await api.products(salon.orgId, salon.locationId);
      if (revision === inventoryRevision.current) {
        setInventory(list);
        setError('');
      }
    } catch (cause) {
      if (revision === inventoryRevision.current) {
        setError(errorText(cause, t));
      }
    }
  }, [api, salon.orgId, salon.locationId, t]);

  useEffect(() => {
    if (tab !== 'products') return;
    void load();
    return () => {
      inventoryRevision.current++;
    };
  }, [load, tab]);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'orders') setTab('products');
      else onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, tab]);

  if (tab === 'orders') return <ShopOrdersScreen {...props} onBack={() => setTab('products')} />;
  const pending = pickupQuantity(inventory?.reserved);
  const header = (
    <View style={styles.header}>
      <Heading>{s.title}</Heading>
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
                setError('');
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
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button label={t.day.refresh} onPress={load} />
        </>
      ) : null}
    </View>
  );

  if (tab === 'shopSettingsTab') {
    return canSeeBase(salon.role) ? (
      <ShopSettingsScreen {...props} canEdit header={header} />
    ) : (
      <View style={styles.header}>
        {header}
        <Text>{t.navigation.noIntegrations}</Text>
      </View>
    );
  }
  return (
    <ProductListSection
      {...props}
      inventory={inventory}
      onReload={load}
      loadFailed={Boolean(error)}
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
  tabs: { flexDirection: 'row', padding: 4, borderRadius: 28, backgroundColor: colors.card },
  tab: {
    flex: 1,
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
