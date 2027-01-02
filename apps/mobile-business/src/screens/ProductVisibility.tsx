import { ShopStockPanel } from './ShopStockPanel';
import { simpleShopWords } from './simpleShopWords';
import { useInlineError } from './SalonDraft';
import { useScreenLifetime } from './HistoryScreen';
import { FormGroup } from '../FormScrollView';
import { type ReactNode, useEffect, useContext, useRef, useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { ApiError, type Locale, type BusinessApi, type CatalogProduct, type Product } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { BusinessNetworkContext, Button, Card, colors, ErrorText, switchTouchTarget } from '../ui';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function cardLabel(card: CatalogProduct) {
  return [card.name, card.brand, card.ean && `EAN ${card.ean}`].filter(Boolean).join(' · ');
}

export function ProductVisibility({
  locale,
  more,
  children,
  catalogReady,
  product,
  api,
  salon,
  t,
  card,
  closed = false,
  onReload,
}: {
  locale: Locale;
  more: boolean;
  children: ReactNode;
  catalogReady: boolean;
  product: Product;
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  card?: CatalogProduct;
  /** The shop for clients does not work in the salon's country yet. */
  closed?: boolean;
  onReload: () => Promise<void>;
}) {
  const s = t.shop;
  const words = simpleShopWords[locale];
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CatalogProduct[] | null>(null);
  const [searchError, setSearchError] = useState('');
  const inlineError = useInlineError(useContext(BusinessNetworkContext), t.error.network);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lifetime = useScreenLifetime(salon, product.id);
  const [written, setWritten] = useState<Product | null>(null);
  const [reloadFailed, setReloadFailed] = useState(false);
  const submitting = useRef(false);
  // Creation and linking are separate writes. A failed link can reuse the new card.
  const pendingCardId = useRef<string | null>(null);
  useEffect(() => {
    pendingCardId.current = null;
  }, [
    salon.orgId,
    salon.locationId,
    product.id,
    product.name,
    product.barcode,
    product.catalogProductId,
  ]);
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current++;
    },
    [salon, product.id],
  );
  async function search(value: string) {
    const current = ++revision.current;
    setQuery(value);
    setFound(null);
    setSearchError('');
    if (value.trim().length < 2) return;
    try {
      const result = await api.catalogSearch(salon.orgId, salon.locationId, value.trim());
      if (current !== revision.current) return;
      if (
        !Array.isArray(result?.products) ||
        !result.products.every(
          (c) =>
            hasText(c?.id) &&
            hasText(c.name) &&
            (c.sellers == null || (Number.isSafeInteger(c.sellers) && c.sellers >= 0)) &&
            (c.brand == null || typeof c.brand === 'string') &&
            (c.ean == null || typeof c.ean === 'string'),
        )
      ) {
        setSearchError(t.error.generic);
        return;
      }
      setFound(result.products);
    } catch (e) {
      if (current === revision.current) setSearchError(errorText(e, t) || t.error.network);
    }
  }
  async function run(action?: () => Promise<boolean>) {
    if (submitting.current) return;
    const signal = lifetime.current!.signal;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      if (action) {
        const confirmed = await action();
        if (signal.aborted) return;
        if (!confirmed) return setError(t.error.generic);
        pendingCardId.current = null;
        setWritten(product);
        setPicking(false);
        revision.current++;
      }
      setReloadFailed(false);
      try {
        await onReload();
      } catch (cause) {
        if (signal.aborted) return;
        setReloadFailed(true);
        setError(errorText(cause, t) || t.error.network);
      }
    } catch (e) {
      if (!signal.aborted)
        setError(
          e instanceof ApiError && e.code === 'EAN_TAKEN'
            ? s.eanTaken
            : errorText(e, t) || t.error.network,
        );
    } finally {
      submitting.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  async function update(changes: {
    inSalonShop?: boolean;
    inMarketplace?: boolean;
    catalogProductId?: string | null;
  }) {
    const saved = await api.updateProduct(salon.orgId, salon.locationId, product.id, changes);
    return (
      saved?.id === product.id &&
      (changes.inSalonShop === undefined || saved.inSalonShop === changes.inSalonShop) &&
      (changes.inMarketplace === undefined || saved.inMarketplace === changes.inMarketplace) &&
      (changes.catalogProductId === undefined ||
        saved.catalogProductId === changes.catalogProductId)
    );
  }
  function patch(changes: Parameters<typeof update>[0]) {
    return run(() => update(changes));
  }
  // The shop also handles read errors in its header. Keep stale actions out
  // of reach until a refreshed inventory replaces this product.
  if (written === product)
    return (
      <View style={styles.section}>
        <Text style={{ color: colors.text }} role="status">
          {t.salon.saved}
        </Text>
        {error ? <ErrorText>{inlineError(error)}</ErrorText> : null}
        {reloadFailed && <Button label={t.retry} disabled={busy} onPress={() => void run()} />}
      </View>
    );
  const canMarket = product.inSalonShop && hasText(product.catalogProductId);
  return (
    <View style={styles.section}>
      {error ? <ErrorText>{inlineError(error)}</ErrorText> : null}
      {closed ? (
        <Text style={styles.small}>{t.salonCountry.shopClosed}</Text>
      ) : (
        <Card>
          <VisibilitySwitch
            label={words.salon}
            value={product.inSalonShop}
            disabled={busy}
            onChange={(value) =>
              void patch({ inSalonShop: value, ...(!value ? { inMarketplace: false } : {}) })
            }
          />
          {(product.canPublishToMarket !== false || product.inMarketplace) && (
            <>
              <VisibilitySwitch
                label={words.market}
                value={product.inMarketplace}
                disabled={busy || (!canMarket && !product.inMarketplace)}
                onChange={(value) => void patch({ inMarketplace: value })}
              />
              {!canMarket && (
                <Text style={styles.small}>
                  {!product.inSalonShop ? s.marketNeedsSalonShop : s.marketNeedsCard}
                </Text>
              )}
            </>
          )}
        </Card>
      )}
      {children}
      {more && (
        <ShopStockPanel
          key={[
            salon.orgId,
            salon.locationId,
            product.id,
            product.catalogProductId,
            product.stockQuantity,
            product.priceGrosze,
          ].join('/')}
          {...{ api, salon, t, locale, onReload }}
          productId={product.id}
        />
      )}
      {more && catalogReady && (
        <Card>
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
                onPress={() => void patch({ catalogProductId: null, inMarketplace: false })}
              />
            </View>
          ) : (
            <View style={styles.cardRow}>
              <Text style={styles.small}>{s.noCard}</Text>
              <Button
                kind="link"
                expanded={picking}
                label={picking ? s.pickClose : s.pick}
                disabled={busy}
                onPress={() => {
                  setPicking(!picking);
                  if (picking) revision.current++;
                  else void search(product.barcode ?? product.name);
                }}
              />
            </View>
          )}
          {picking ? (
            <View style={styles.picker}>
              <Text style={styles.label}>{s.search}</Text>
              <FormGroup>
                <TextInput
                  accessibilityLabel={s.search}
                  accessibilityHint={searchError || undefined}
                  aria-invalid={Boolean(searchError)}
                  aria-describedby={
                    inlineError(searchError) ? `catalog-search-error-${product.id}` : undefined
                  }
                  value={query}
                  onChangeText={(v) => void search(v)}
                  style={[styles.input, !!searchError && { borderColor: colors.danger }]}
                />
                {searchError ? (
                  <>
                    <ErrorText nativeID={`catalog-search-error-${product.id}`}>
                      {inlineError(searchError) && '! ' + searchError}
                    </ErrorText>
                    <Button
                      kind="secondary"
                      label={t.retry}
                      a11yLabel={`${t.retry}: ${s.search}`}
                      onPress={() => search(query)}
                    />
                  </>
                ) : null}
              </FormGroup>
              {found && found.length > 0 ? (
                found.map((c) => (
                  <View key={c.id} style={styles.foundRow}>
                    <Text style={styles.small}>
                      {cardLabel(c)}
                      {c.sellers > 0 ? ` · ${fill(s.sellers, { n: String(c.sellers) })}` : ''}
                    </Text>
                    <Button
                      kind="secondary"
                      label={s.choose}
                      a11yLabel={fill(s.chooseCard, { name: cardLabel(c) })}
                      disabled={busy}
                      onPress={() => void patch({ catalogProductId: c.id })}
                    />
                  </View>
                ))
              ) : found ? (
                <Text role="status" accessibilityLiveRegion="polite" style={styles.small}>
                  {s.nothingFound}
                </Text>
              ) : null}
              <Button
                kind="secondary"
                label={fill(s.newCard, { name: product.name })}
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    const signal = lifetime.current!.signal;
                    if (!pendingCardId.current) {
                      const made = await api.createCatalogCard(salon.orgId, salon.locationId, {
                        name: product.name,
                        ean:
                          product.barcode && /^\d{8,14}$/.test(product.barcode)
                            ? product.barcode
                            : null,
                      });
                      if (signal.aborted) return false;
                      if (!hasText(made?.id)) throw new Error('Missing catalog card id');
                      pendingCardId.current = made.id;
                    }
                    return update({
                      catalogProductId: pendingCardId.current,
                    });
                  })
                }
              />
            </View>
          ) : null}
        </Card>
      )}
    </View>
  );
}

function VisibilitySwitch({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 48 }}>
      <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: colors.ink }}>{label}</Text>
      <Switch
        style={switchTouchTarget}
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.line }}
        ios_backgroundColor={colors.line}
        thumbColor={value ? colors.onAccent : colors.knob}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  section: { gap: 8 },
  small: { color: colors.muted, fontSize: 14 },
  cardRow: { gap: 4 },
  picker: { gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
  foundRow: { gap: 6, paddingVertical: 4 },
  label: { fontSize: 14, color: colors.muted },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 10,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.card,
  },
}));
