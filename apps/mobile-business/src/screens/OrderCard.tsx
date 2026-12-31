import { useContext, type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { BusinessApi } from '../api';
import { colors, Pressable } from '../ui';
import { OrdersBusy } from './ShippingOrderRow';
import { OrderPhoto } from './OrderSheet';

export function OrderTab({
  label,
  count,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  count?: number;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      aria-pressed={selected}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.tab, selected && styles.selected]}
    >
      <Text style={[styles.tabText, selected && styles.white]}>
        {count !== undefined && Number.isSafeInteger(count) && count >= 0
          ? label + ' · ' + count
          : label}
      </Text>
    </Pressable>
  );
}

function orderText(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function orderSummary(parts: string[]) {
  return parts.filter((part) => part.trim()).join(' · ');
}

export function OrderCard({
  api,
  client: rawClient,
  product: rawProduct,
  detail: rawDetail,
  label: rawLabel,
  photoId,
  onPress,
  action: rawAction,
  disabled,
  finished: rawFinished,
  success,
  children,
}: {
  api: BusinessApi;
  client: string;
  product: string;
  detail: string;
  label: string;
  photoId?: string | null;
  onPress: () => void;
  action?: string;
  disabled?: boolean;
  finished?: string;
  success?: boolean;
  children?: ReactNode;
}) {
  const client = orderText(rawClient);
  const product = orderText(rawProduct);
  const detail = orderText(rawDetail);
  const action = orderText(rawAction).trim();
  const finished = orderText(rawFinished).trim();
  const label = orderSummary(orderText(rawLabel).split(' · '));
  const busy = useContext(OrdersBusy);
  const { fontScale } = useWindowDimensions();
  return (
    <View style={finished ? styles.finished : styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          label ||
          (finished || action
            ? orderSummary([finished || action, client, product, detail])
            : undefined)
        }
        disabled={disabled || busy}
        accessibilityState={{ disabled: disabled || busy }}
        onPress={onPress}
        style={styles.row}
      >
        {!finished && <OrderPhoto api={api} id={photoId} />}
        <View style={[styles.info, fontScale >= 1.5 && { flexBasis: '100%' }]}>
          <Text style={styles.name}>{client}</Text>
          {finished ? (
            <Text style={styles.note}>{orderSummary([product, detail])}</Text>
          ) : (
            <>
              <Text style={styles.product}>{product}</Text>
              <Text style={styles.note}>{detail}</Text>
            </>
          )}
        </View>
        {finished ? (
          <Text style={[styles.note, { fontWeight: '700' }, success && { color: colors.success }]}>
            {finished}
          </Text>
        ) : action ? (
          <View style={[styles.action, (disabled || busy) && { opacity: 0.6 }]}>
            <Text style={styles.actionText}>{action}</Text>
          </View>
        ) : (
          children
        )}
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  tab: { flex: 1, borderRadius: 24, justifyContent: 'center', alignItems: 'center', padding: 6 },
  selected: { backgroundColor: colors.ink },
  tabText: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.ink,
    maxWidth: '100%',
  },
  white: { color: colors.card },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  finished: { borderBottomWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 12 },
  info: { flexBasis: 96, flexGrow: 1, flexShrink: 1, maxWidth: '100%' },
  name: { fontSize: 16, fontWeight: '800', color: colors.ink },
  product: { fontSize: 14, color: colors.ink },
  note: { fontSize: 14, color: colors.muted, maxWidth: '100%' },
  action: {
    minWidth: 44,
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  actionText: {
    maxWidth: '100%',
    fontSize: 16,
    fontWeight: '700',
    color: colors.card,
    textAlign: 'center',
  },
});
