import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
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

export function ShopStockPanel({
  api,
  salon,
  productId,
  t,
  locale,
  onReload,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  productId: string;
  t: Dictionary;
  locale: Locale;
  onReload: () => Promise<void>;
}) {
  const [state, set] = useState(closedStock);
  const w = stockWords[locale];
  const pending = useRef(false);
  const panel = stockPanel(
    state,
    set,
    w,
    (price) => formatPrice(price, salon.currency, locale),
    async (change) => {
      if (pending.current) throw new Error();
      pending.current = true;
      try {
        return await withNetworkTimeout(
          api.shopStock(salon.orgId, salon.locationId, productId, change),
        );
      } finally {
        pending.current = false;
        if (change?.action === 'promotion') {
          invalidateSaleStock(salon, false);
          void onReload();
        }
      }
    },
    (cause) => errorText(cause, t) || t.error.network,
  );
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="secondary"
        label={w.title}
        expanded={panel.open}
        disabled={state.busy}
        onPress={panel.toggle}
      />
      {panel.open && (
        <FormCard>
          {state.error && (
            <>
              <ErrorText>{state.error}</ErrorText>
              <Button label={t.retry} onPress={panel.retry} disabled={state.busy} />
            </>
          )}
          {state.busy && <Text role="status">{t.loading}</Text>}
          {panel.rows.map(({ text, label, action }, index) => (
            <View key={index} style={{ gap: 4 }}>
              {text && <Text style={{ color: colors.ink, fontSize: 15 }}>{text}</Text>}
              {label && action && (
                <Button kind="link" label={label} disabled={state.busy} onPress={action} />
              )}
            </View>
          ))}
          {state.editor && (
            <>
              <Text>{panel.context}</Text>
              {panel.inputs.map(({ field, label, error, value, update }) => (
                <View key={field}>
                  <Text>{label}</Text>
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
              <FormButton label={t.products.save} busy={state.busy} onPress={panel.save} />
              <Button
                kind="link"
                label={t.products.cancel}
                disabled={state.busy}
                onPress={panel.cancel}
              />
            </>
          )}
        </FormCard>
      )}
    </View>
  );
}
