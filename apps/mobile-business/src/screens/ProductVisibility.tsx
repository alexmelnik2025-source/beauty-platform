import { FormGroup } from '../FormScrollView';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type CatalogProduct, type Product } from '../api';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

export function ProductVisibility({
  product,
  api,
  salon,
  t,
  card,
  onReload,
}: {
  product: Product;
  api: BusinessApi;
  salon: SalonChoice;
  t: Dictionary;
  card?: CatalogProduct;
  onReload: () => Promise<void>;
}) {
  const s = t.shop;
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CatalogProduct[] | null>(null);
  const [searchError, setSearchError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  async function search(value: string) {
    const current = ++revision.current;
    setQuery(value);
    setFound(null);
    setSearchError('');
    if (value.trim().length < 2) return;
    try {
      const result = await api.catalogSearch(salon.orgId, salon.locationId, value.trim());
      if (current === revision.current) setFound(result.products);
    } catch (e) {
      if (current === revision.current) setSearchError(errorText(e, t));
    }
  }
  async function run(action: () => Promise<unknown>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      await onReload();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'EAN_TAKEN' ? s.eanTaken : errorText(e, t));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function patch(changes: {
    inSalonShop?: boolean;
    inMarketplace?: boolean;
    catalogProductId?: string | null;
  }) {
    return run(() => api.updateProduct(salon.orgId, salon.locationId, product.id, changes));
  }
  const canMarket = product.inSalonShop && Boolean(product.catalogProductId);
  return (
    <View style={styles.section}>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        kind="secondary"
        label={product.inSalonShop ? s.hideFromSalon : s.showInSalon}
        disabled={busy}
        onPress={() =>
          void patch({
            inSalonShop: !product.inSalonShop,
            ...(product.inSalonShop ? { inMarketplace: false } : {}),
          })
        }
      />
      {product.canPublishToMarket === false && !product.inMarketplace ? null : canMarket ? (
        <Button
          kind="secondary"
          label={product.inMarketplace ? s.stopMarketplace : s.startMarketplace}
          disabled={busy}
          onPress={() => void patch({ inMarketplace: !product.inMarketplace })}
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
              aria-describedby={searchError ? `catalog-search-error-${product.id}` : undefined}
              value={query}
              onChangeText={(v) => void search(v)}
              style={[styles.input, !!searchError && { borderColor: colors.danger }]}
            />
            {searchError ? (
              <>
                <ErrorText nativeID={`catalog-search-error-${product.id}`}>
                  ! {searchError}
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
                      await api.updateProduct(salon.orgId, salon.locationId, product.id, {
                        catalogProductId: c.id,
                      });
                      setPicking(false);
                    })
                  }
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
                const made = await api.createCatalogCard(salon.orgId, salon.locationId, {
                  name: product.name,
                  ean:
                    product.barcode && /^\d{8,14}$/.test(product.barcode) ? product.barcode : null,
                });
                await api.updateProduct(salon.orgId, salon.locationId, product.id, {
                  catalogProductId: made.id,
                });
                setPicking(false);
              })
            }
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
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
});
