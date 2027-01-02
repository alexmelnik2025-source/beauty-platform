import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type Location,
  type ShopPolicyChange,
} from '../api';
import { errorText } from '../errors';
import { FormScrollView } from '../FormScrollView';
import { FormField, FieldError } from '../formFields';
import type { Dictionary } from '../i18n';
import { parseStock } from '../stock';
import { Button, colors, Pressable, switchTouchTarget } from '../ui';
import { locationCache } from '../salonReadCache';
import { useScreenLifetime } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { holdLabel, shopPolicyWords } from './shopPolicyWords';
import { themedStyles } from '../theme';

function validPolicy(saved: Location, change: ShopPolicyChange) {
  const { shopReservationDays: days, shopLowStockAt: stock, shopPaused } = saved;
  // A partial response may omit a setting, but must not contradict the requested value.
  if ('shopPaused' in change && shopPaused !== undefined && shopPaused !== change.shopPaused)
    return false;
  if ('shopReservationDays' in change && days !== undefined && days !== change.shopReservationDays)
    return false;
  if ('shopLowStockAt' in change && stock !== undefined && stock !== change.shopLowStockAt)
    return false;
  return (
    (days === undefined || (Number.isInteger(days) && days >= 1 && days <= 90)) &&
    (stock == null || (Number.isInteger(stock) && stock >= 0 && stock <= 100_000)) &&
    (shopPaused === undefined || typeof shopPaused === 'boolean')
  );
}

export function ShopPolicyRows({
  api,
  salon,
  locale,
  t,
  location,
  canEdit,
  closed = false,
  onSaved,
  onRefresh,
}: {
  api: BusinessApi;
  salon: SalonChoice;
  locale: Locale;
  t: Dictionary;
  location: Location;
  canEdit: boolean;
  /** No shop for clients in this country: only the stock warning is left. */
  closed?: boolean;
  onSaved: (saved: Location) => void;
  onRefresh: () => void;
}) {
  const confirmedDays = location.shopReservationDays ?? 14;
  const { fontScale } = useWindowDimensions();
  const w = shopPolicyWords[locale];
  const lifetime = useScreenLifetime(salon);
  const [sheet, setSheet] = useState<'days' | 'stock' | null>(null);
  const [days, setDays] = useState(confirmedDays);
  const [stock, setStock] = useState('');
  const [error, setError] = useState<{ message?: string; stock?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const disabled = !canEdit || busy;
  const threshold = parseStock(stock);
  function close() {
    if (lock.current) return;
    setSheet(null);
    setError({});
  }
  async function save(change: ShopPolicyChange) {
    if (disabled || lock.current) return;
    const signal = lifetime.current!.signal;
    lock.current = true;
    setBusy(true);
    setError({});
    try {
      const saved = await api.updateLocation(
        salon.orgId,
        salon.locationId,
        location.version,
        change,
      );
      if (signal.aborted) return;
      if (
        !Number.isSafeInteger(saved?.version) ||
        saved.version <= location.version ||
        (saved.id !== undefined && saved.id !== salon.locationId) ||
        !validPolicy(saved, change)
      ) {
        setError({ message: t.error.generic });
        onRefresh();
        return;
      }
      onSaved({ ...location, ...change, ...saved });
      setSheet(null);
    } catch (cause) {
      if (signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 409) {
        setError({ message: t.salon.changedMeanwhile });
        onRefresh();
      } else if (
        sheet === 'stock' &&
        cause instanceof ApiError &&
        cause.code === 'VALIDATION_ERROR' &&
        cause.details.some(({ path }) => path === 'shopLowStockAt')
      ) {
        setError({ stock: true });
      } else setError({ message: errorText(cause, t) || t.offline.title });
    } finally {
      locationCache.clear(salon);
      lock.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  function label(title: string, hint: string) {
    return (
      <View
        style={{
          flexGrow: 1,
          flexBasis: fontScale >= 1.5 ? '100%' : 0,
          minWidth: 'auto',
          maxWidth: '100%',
        }}
      >
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.muted}>{hint}</Text>
      </View>
    );
  }
  const presets = [...new Set([3, 7, 14, 30, confirmedDays, days])];
  return (
    <>
      {!closed && (
        <View style={[styles.row, { flexWrap: 'wrap' }]}>
          {label(w.pause, w.reason)}
          <Switch
            trackColor={{ true: colors.accent, false: colors.line }}
            ios_backgroundColor={colors.line}
            thumbColor={(location.shopPaused ?? false) ? colors.onAccent : colors.knob}
            style={switchTouchTarget}
            accessibilityLabel={w.pause}
            disabled={disabled}
            value={location.shopPaused ?? false}
            onValueChange={(shopPaused) => void save({ shopPaused })}
          />
        </View>
      )}
      {(
        [
          ['days', w.hold, w.missed, holdLabel(locale, confirmedDays)],
          [
            'stock',
            w.warn,
            w.low,
            location.shopLowStockAt == null ? '—' : location.shopLowStockAt + ' ' + w.unit,
          ],
        ] as const
      )
        .filter(([id]) => !closed || id === 'stock')
        .map(([id, title, hint, value]) => (
          <Pressable
            key={id}
            style={[styles.row, { flexWrap: 'wrap' }]}
            accessibilityRole="button"
            accessibilityLabel={[
              title,
              hint,
              id === 'stock' && location.shopLowStockAt == null ? w.off : value,
            ].join(', ')}
            disabled={disabled}
            onPress={() => {
              setDays(confirmedDays);
              setStock(String(location.shopLowStockAt ?? ''));
              setError({});
              setSheet(id);
            }}
          >
            {label(title, hint)}
            <Text style={{ ...styles.muted, fontSize: 16, maxWidth: '100%' }}>{value} ›</Text>
          </Pressable>
        ))}
      {!sheet && <FieldError message={error.message} />}
      {sheet && (
        <Modal transparent animationType="slide" onRequestClose={close}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.products.cancel}
              onPress={close}
              style={StyleSheet.absoluteFill}
            />
            <View
              accessibilityViewIsModal
              style={{
                maxHeight: '92%',
                backgroundColor: colors.card,
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
              }}
            >
              <FormScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 18, paddingTop: 12, paddingBottom: 32, gap: 12 }}
              >
                <View
                  style={{
                    height: 4,
                    width: 40,
                    borderRadius: 2,
                    backgroundColor: colors.line,
                    alignSelf: 'center',
                  }}
                />
                <Text
                  accessibilityRole="header"
                  style={{ fontWeight: '700', fontSize: 21, color: colors.ink }}
                >
                  {sheet === 'days' ? w.hold : w.warn}
                </Text>
                <Text style={styles.muted}>{sheet === 'days' ? w.release : w.hint}</Text>
                {sheet === 'days' ? (
                  <View>
                    {presets
                      .sort((a, b) => a - b)
                      .map((n) => (
                        <Pressable
                          key={n}
                          accessibilityRole="radio"
                          aria-checked={days === n}
                          accessibilityState={{ checked: days === n }}
                          disabled={disabled}
                          style={styles.row}
                          onPress={() => {
                            setDays(n);
                            setError({});
                          }}
                        >
                          <Text style={[styles.title, { flex: 1 }]}>{holdLabel(locale, n)}</Text>
                          <View
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: 11,
                              borderWidth: days === n ? 7 : 2,
                              borderColor: days === n ? colors.accent : colors.line,
                            }}
                          />
                        </Pressable>
                      ))}
                  </View>
                ) : (
                  <FormField
                    accessibilityLabel={w.low + ' (' + w.unit + ')'}
                    keyboardType="number-pad"
                    editable={!disabled}
                    value={stock}
                    onChangeText={(value) => {
                      setStock(value);
                      setError({});
                    }}
                    placeholder={w.unit}
                    error={
                      threshold === undefined || error.stock ? t.products.stockInvalid : undefined
                    }
                    style={{
                      borderRadius: 12,
                      borderColor: colors.line,
                      borderWidth: 1,
                      padding: 12,
                      minHeight: 48,
                    }}
                  />
                )}
                <FieldError message={error.message} />
                <Button
                  label={w.done}
                  busy={busy}
                  disabled={disabled || (sheet === 'stock' && threshold === undefined)}
                  onPress={() => {
                    if (sheet === 'days') return save({ shopReservationDays: days });
                    if (threshold !== undefined) return save({ shopLowStockAt: threshold });
                  }}
                />
              </FormScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
    </>
  );
}

const styles = themedStyles(() => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 10,
    paddingBottom: 4,
    minHeight: 52,
  },
  title: { fontWeight: '600', fontSize: 16, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
}));
