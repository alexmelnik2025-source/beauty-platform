import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, FlatList, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type CatalogProduct,
  type Locale,
  type Product,
  type ProductList,
} from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { canSeeBase } from '../baseStatus';
import { ProductListSection } from './ProductListSection';
import { BaseStatusCard } from './BaseStatusCard';
import type { SalonChoice } from './SalonsScreen';

type OnlineChanges = {
  catalogProductId?: string | null;
  inSalonShop?: boolean;
  inMarketplace?: boolean;
};

type ShopTab = 'products' | 'online' | 'integrations';

export function MyShopScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const s = t.shop;
  const [tab, setTab] = useState<ShopTab>('products');
  const [inventory, setInventory] = useState<ProductList | null>(null);
  const products = useMemo(() => inventory?.products.filter((p) => p.active) ?? null, [inventory]);
  const inShop = useMemo(() => products?.filter((p) => p.inSalonShop).length ?? 0, [products]);
  const inventoryRevision = useRef(0);
  const updateProducts = (products: Product[]) => {
    inventoryRevision.current++;
    setInventory((current) => current && { ...current, products });
  };
  const catalogRevision = useRef(0);
  const [cards, setCards] = useState<Record<string, CatalogProduct>>({});
  const [picking, setPicking] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CatalogProduct[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (refreshCards = true) => {
      const revision = ++inventoryRevision.current;
      const list = await api.products(salon.orgId, salon.locationId).catch((e: unknown) => {
        if (revision === inventoryRevision.current) throw e;
        return null;
      });
      if (!list || revision !== inventoryRevision.current) return;
      setInventory(list);
      if (!refreshCards) return;
      const catalogRequest = ++catalogRevision.current;
      const ids = [...new Set(list.products.map((p) => p.catalogProductId).filter(Boolean))];
      const got = await Promise.all(
        ids.map((id) =>
          api.catalogCard(salon.orgId, salon.locationId, id as string).catch(() => null),
        ),
      );
      if (catalogRequest !== catalogRevision.current) return;
      setCards(
        Object.fromEntries(
          got.filter((c): c is CatalogProduct => c !== null).map((c) => [c.id, c]),
        ),
      );
    },
    [api, salon.orgId, salon.locationId],
  );

  useEffect(() => {
    if (tab !== 'integrations') void load().catch((e: unknown) => setError(errorText(e, t)));
  }, [load, t, tab]);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        await action();
        await load();
      } catch (e) {
        // A card with this EAN exists: the salon picks it from the list instead.
        setError(e instanceof ApiError && e.code === 'EAN_TAKEN' ? s.eanTaken : errorText(e, t));
      } finally {
        setBusy(false);
      }
    },
    [busy, load, s.eanTaken, t],
  );

  const patch = useCallback(
    (id: string, changes: OnlineChanges) =>
      run(() => api.updateProduct(salon.orgId, salon.locationId, id, changes)),
    [api, salon.orgId, salon.locationId, run],
  );

  const search = useCallback(
    async (q: string) => {
      setQuery(q);
      if (q.trim().length < 2) {
        setFound(null);
        return;
      }
      try {
        setFound((await api.catalogSearch(salon.orgId, salon.locationId, q.trim())).products);
      } catch (e) {
        setError(errorText(e, t));
      }
    },
    [api, salon.orgId, salon.locationId, t],
  );

  const togglePicker = useCallback(
    (product: Product | null) => {
      setPicking(product?.id ?? null);
      if (!product) return;
      setFound(null);
      void search(product.barcode ?? product.name);
    },
    [search],
  );

  const header = (
    <View style={styles.header}>
      <Button kind="link" label={s.back} onPress={onBack} />
      <Heading>{s.title}</Heading>
      <View style={styles.tabs} accessibilityRole="tablist">
        {(['products', 'online', 'integrations'] as const).map((item) => (
          <Pressable
            accessibilityLabel={t.navigation[item]}
            key={item}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === item, disabled: busy }}
            aria-selected={tab === item}
            disabled={busy}
            onPress={() => {
              setError('');
              setPicking(null);
              setTab(item);
            }}
            style={[styles.tab, item === 'online' && styles.wideTab, tab === item && styles.tabOn]}
          >
            <Text style={styles.tabText}>{t.navigation[item]}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );

  if (tab === 'products') {
    return (
      <ProductListSection
        {...props}
        catalogCards={cards}
        inventory={inventory}
        loadFailed={Boolean(error)}
        onReload={() => load(false)}
        onProductsChanged={updateProducts}
        header={header}
      />
    );
  }
  if (tab === 'integrations') {
    return (
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        {header}
        {canSeeBase(salon.role) ? (
          <BaseStatusCard
            api={api}
            t={t}
            salon={salon}
            onSynced={() => void load().catch((e: unknown) => setError(errorText(e, t)))}
          />
        ) : (
          <Text style={styles.muted}>{t.navigation.noIntegrations}</Text>
        )}
      </ScrollView>
    );
  }

  return (
    <FlatList
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      data={products ?? undefined}
      keyExtractor={productKey}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
          <Text style={styles.muted}>{s.pickupOnly}</Text>
          {products ? (
            <Text style={styles.summary}>
              {fill(s.summary, { shown: String(inShop), all: String(products.length) })}
            </Text>
          ) : (
            <Text style={styles.muted}>{t.loading}</Text>
          )}
          {products && products.length === 0 ? <Text style={styles.muted}>{s.empty}</Text> : null}
        </View>
      }
      renderItem={({ item: x }) => (
        <OnlineProductRow
          product={x}
          s={s}
          locale={props.locale}
          currency={salon.currency}
          card={x.catalogProductId ? cards[x.catalogProductId] : undefined}
          busy={busy}
          picking={picking === x.id}
          onPick={togglePicker}
          patch={patch}
        >
          {picking === x.id ? (
            <View style={styles.picker}>
              <Text style={styles.label}>{s.search}</Text>
              <TextInput
                accessibilityLabel={s.search}
                value={query}
                onChangeText={(v) => void search(v)}
                style={styles.input}
                autoFocus
              />
              {found && found.length > 0 ? (
                found.map((c) => (
                  <View key={c.id} style={styles.foundRow}>
                    <Text style={styles.small}>
                      {c.name}
                      {c.brand ? ` · ${c.brand}` : ''}
                      {c.ean ? ` · EAN ${c.ean}` : ''}
                      {c.sellers > 0 ? ` · ${fill(s.sellers, { n: String(c.sellers) })}` : ''}
                    </Text>
                    <Button
                      kind="secondary"
                      label={s.choose}
                      a11yLabel={fill(s.chooseCard, { name: c.name })}
                      disabled={busy}
                      onPress={() =>
                        void run(async () => {
                          await api.updateProduct(salon.orgId, salon.locationId, x.id, {
                            catalogProductId: c.id,
                          });
                          setPicking(null);
                        })
                      }
                    />
                  </View>
                ))
              ) : found ? (
                <Text style={styles.small}>{s.nothingFound}</Text>
              ) : null}
              <Button
                kind="secondary"
                label={fill(s.newCard, { name: x.name })}
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    const made = await api.createCatalogCard(salon.orgId, salon.locationId, {
                      name: x.name,
                      ean: x.barcode && /^\d{8,14}$/.test(x.barcode) ? x.barcode : null,
                    });
                    await api.updateProduct(salon.orgId, salon.locationId, x.id, {
                      catalogProductId: made.id,
                    });
                    setPicking(null);
                  })
                }
              />
            </View>
          ) : null}
        </OnlineProductRow>
      )}
    />
  );
}

const productKey = (product: Product) => product.id;

const OnlineProductRow = memo(function OnlineProductRow({
  product,
  s,
  locale,
  currency,
  card,
  busy,
  picking,
  onPick,
  patch,
  children,
}: {
  product: Product;
  s: Dictionary['shop'];
  locale: Locale;
  currency: string;
  card?: CatalogProduct;
  busy: boolean;
  picking: boolean;
  onPick: (product: Product | null) => void;
  patch: (id: string, changes: OnlineChanges) => Promise<void>;
  children: ReactNode;
}) {
  const canMarket = product.inSalonShop && Boolean(product.catalogProductId);
  return (
    <Card>
      <View style={styles.titleRow}>
        <Text style={styles.name}>{product.name}</Text>
        <Text style={styles.muted}>
          {formatPrice(product.priceGrosze, currency, locale)}
          {product.stockQuantity !== null
            ? ` · ${fill(s.pieces, { n: String(product.stockQuantity) })}`
            : ''}
        </Text>
      </View>
      <Button
        kind="secondary"
        label={product.inSalonShop ? s.hideFromSalon : s.showInSalon}
        disabled={busy}
        onPress={() =>
          void patch(product.id, {
            inSalonShop: !product.inSalonShop,
            ...(product.inSalonShop ? { inMarketplace: false } : {}),
          })
        }
      />
      {canMarket ? (
        <Button
          kind="secondary"
          label={product.inMarketplace ? s.stopMarketplace : s.startMarketplace}
          disabled={busy}
          onPress={() => void patch(product.id, { inMarketplace: !product.inMarketplace })}
        />
      ) : (
        <Text style={styles.small}>
          {!product.inSalonShop ? s.marketNeedsSalonShop : s.marketNeedsCard}
        </Text>
      )}
      {card ? (
        <View style={styles.cardRow}>
          <Text style={styles.small}>
            {s.card}: {card.name}
            {card.brand ? ` · ${card.brand}` : ''}
            {card.ean ? ` · EAN ${card.ean}` : ''}
            {card.sellers > 1 ? ` · ${fill(s.sellers, { n: String(card.sellers) })}` : ''}
          </Text>
          <Button
            kind="link"
            label={s.unlink}
            disabled={busy}
            onPress={() => void patch(product.id, { catalogProductId: null, inMarketplace: false })}
          />
        </View>
      ) : (
        <View style={styles.cardRow}>
          <Text style={styles.small}>{s.noCard}</Text>
          <Button
            kind="link"
            label={picking ? s.pickClose : s.pick}
            disabled={busy}
            onPress={() => onPick(picking ? null : product)}
          />
        </View>
      )}
      {children}
    </Card>
  );
});

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12 },
  header: { gap: 12 },
  tabs: { flexDirection: 'row', padding: 3, borderRadius: 10, backgroundColor: colors.soft },
  tab: {
    flex: 1,
    paddingVertical: 6,
    minHeight: 44,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  wideTab: { flex: 1.45 },
  tabOn: { backgroundColor: colors.card },
  tabText: {
    textAlign: 'center',
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 13,
    fontWeight: '600',
  },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 14 },
  summary: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  cardRow: { gap: 4 },
  picker: { gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
  foundRow: { gap: 6, paddingVertical: 4 },
  label: { fontSize: 14, color: colors.muted },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 10,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.card,
  },
});
