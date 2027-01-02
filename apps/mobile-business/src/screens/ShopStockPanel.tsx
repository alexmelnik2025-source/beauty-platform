import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { stockChange, type Batch, type ShopStock } from '../../../shared/shopStock';
import { closedStock, stockPanel } from '../../../shared/shopStockPanel';
import { stockWords } from '../../../shared/shopStockWords';
import type { BusinessApi, Locale } from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { FormCard, FormButton } from '../FormScrollView';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { invalidateSaleStock } from './ProductSalesSection';
import type { SalonChoice } from './SalonsScreen';

function nonBlank(value: string) {
  return typeof value === 'string' && value.trim().length > 0;
}

function completeLot(lot: Batch) {
  return (
    nonBlank(lot?.id) &&
    nonBlank(lot.manufacturer) &&
    nonBlank(lot.code) &&
    Number.isSafeInteger(lot.quantity) &&
    Number.isSafeInteger(lot.held) &&
    (lot.expiresOn === null || nonBlank(lot.expiresOn)) &&
    (lot.paoMonths === null || Number.isSafeInteger(lot.paoMonths)) &&
    ['unchecked', 'pending', 'approved', 'rejected', 'expired', 'invalid', 'recalled'].includes(
      lot.status,
    )
  );
}

function completeStock(stock: ShopStock) {
  return (
    nonBlank(stock?.version) &&
    typeof stock.canAssign === 'boolean' &&
    (stock.stockQuantity === null) === (stock.free === null) &&
    Number.isSafeInteger(stock.held) &&
    Number.isSafeInteger(stock.priceGrosze) &&
    [stock.stockQuantity, stock.free, stock.pending, stock.compareAtPriceGrosze].every(
      (value) => value === null || Number.isSafeInteger(value),
    ) &&
    Array.isArray(stock.lots) &&
    stock.lots.every(completeLot)
  );
}

type StockProps = {
  api: BusinessApi;
  salon: SalonChoice;
  productId: string;
  t: Dictionary;
  locale: Locale;
  onReload: () => Promise<void>;
};

export function ShopStockPanel(props: StockProps) {
  const { salon, productId } = props;
  return (
    <ProductStock key={JSON.stringify([salon.orgId, salon.locationId, productId])} {...props} />
  );
}

function ProductStock({ api, salon, productId, t, locale, onReload }: StockProps) {
  const [state, set] = useState(closedStock);
  const w = stockWords[locale];
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const pending = useRef(false);
  const refreshPrice = useRef(false);
  // Ignore a second tap before the busy state reaches the controls.
  const guard = (action: () => void | Promise<void>) => async () => {
    if (pending.current) return;
    pending.current = true;
    try {
      await action();
    } finally {
      pending.current = false;
    }
  };
  const panel = stockPanel(
    state,
    (next) => {
      // Revalidate the reported field only. Expiry and PAO can satisfy the same rule.
      if (state.invalid && next.editor && next.stock && next.draft !== state.draft) {
        const result = stockChange(w, next.stock, next.editor, next.draft);
        if ('field' in result && result.field === state.invalid.field) {
          set({ ...next, invalid: result });
          return;
        }
      }
      set(next);
    },
    w,
    (price) => formatPrice(price, salon.currency, locale),
    async (change) => {
      try {
        const stock = await withNetworkTimeout(
          api.shopStock(salon.orgId, salon.locationId, productId, change),
        );
        if (!completeStock(stock)) throw new Error('Incomplete stock response');
        return stock;
      } finally {
        if (change?.action === 'promotion') {
          invalidateSaleStock(salon, false);
          refreshPrice.current = true;
        }
        // A retry reads stock and refreshes the list without repeating the write.
        if (mounted.current && refreshPrice.current) {
          await withNetworkTimeout(onReload());
          refreshPrice.current = false;
        }
      }
    },
    (cause) => errorText(cause, t) || t.error.network,
  );
  // A tracked product may have no unassigned balance row yet.
  const stock = state.stock;
  if (stock && !state.editor && stock.free !== null && stock.pending === null) {
    panel.rows[0]!.text = [
      w.stock + ' ' + stock.stockQuantity,
      w.held + ' ' + stock.held,
      w.free + ' ' + stock.free,
    ].join(' · ');
  }
  // LOT codes are unique only within a manufacturer. Match actions in lot order.
  const manufacturers = new Map<string, string[]>();
  for (const lot of state.stock?.lots ?? []) {
    for (const action of [w.count, w.editLabel]) {
      const label = action + ' · ' + lot.code;
      const names = manufacturers.get(label) ?? [];
      names.push(lot.manufacturer);
      manufacturers.set(label, names);
    }
  }

  for (const [label, names] of manufacturers) {
    if (names.length === 1) manufacturers.delete(label);
  }
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="secondary"
        label={w.title}
        expanded={panel.open}
        disabled={state.busy}
        onPress={guard(panel.toggle)}
      />
      {panel.open && (
        <FormCard>
          {state.error && (
            <>
              <ErrorText>{state.error}</ErrorText>
              <Button label={t.retry} onPress={guard(panel.retry)} disabled={state.busy} />
            </>
          )}
          {state.busy && (
            <Text style={{ color: colors.text }} role="status">
              {t.loading}
            </Text>
          )}
          {panel.rows.map(({ text, label, action }, index) => (
            <View key={index} style={{ gap: 4 }}>
              {text && <Text style={{ color: colors.ink, fontSize: 15 }}>{text}</Text>}
              {label && action && (
                <Button
                  kind="link"
                  label={label}
                  a11yLabel={
                    manufacturers.get(label)?.length
                      ? label + ' · ' + manufacturers.get(label)?.shift()
                      : undefined
                  }
                  disabled={state.busy}
                  onPress={guard(action)}
                />
              )}
            </View>
          ))}
          {state.editor && (
            <>
              <Text style={{ color: colors.text }}>{panel.context}</Text>
              {panel.inputs.map(({ field, label, error, value, update }) => (
                <View key={field}>
                  <Text style={{ color: colors.text }}>{label}</Text>
                  <FormField
                    accessibilityLabel={label}
                    value={value}
                    error={error}
                    editable={!state.busy}
                    maxLength={120}
                    onChangeText={update}
                    keyboardType={
                      field === 'promotion'
                        ? 'decimal-pad'
                        : field === 'quantity' || field === 'paoMonths'
                          ? 'number-pad'
                          : 'default'
                    }
                    style={{
                      color: colors.ink,
                      borderColor: colors.line,
                      borderWidth: 1,
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 16,
                    }}
                  />
                </View>
              ))}
              <FormButton label={t.products.save} busy={state.busy} onPress={guard(panel.save)} />
              <Button
                kind="link"
                label={t.products.cancel}
                disabled={state.busy}
                onPress={guard(panel.cancel)}
              />
            </>
          )}
        </FormCard>
      )}
    </View>
  );
}
