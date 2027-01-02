import { useContext, useState, type ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { BusinessApi } from '../api';
import { colors, Pressable } from '../ui';
import { OrdersBusy } from './ShippingOrderRow';
import { OrderPhoto } from './OrderSheet';
import { themedStyles } from '../theme';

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
      <Text style={[styles.tabText, selected && { color: colors.ink }]}>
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

export type CardItem = { name: string; photoId?: string | null };

function CardHead({ client, detail, amount }: { client: string; detail: string; amount?: string }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.head}>
      <View style={[styles.info, fontScale >= 1.5 && { flexBasis: '100%' }]}>
        <Text style={styles.name}>{client}</Text>
        <Text style={styles.note}>{detail}</Text>
      </View>
      {amount ? <Text style={styles.amount}>{amount}</Text> : null}
    </View>
  );
}

function CardItems({ api, items }: { api: BusinessApi; items: CardItem[] }) {
  return (
    <View style={styles.items}>
      {items.map((item, index) => (
        <View key={index} style={styles.item}>
          <OrderPhoto api={api} id={item.photoId} />
          <Text style={styles.product}>{item.name}</Text>
        </View>
      ))}
    </View>
  );
}

/** All waiting orders of one client: one button for everything, each order opens on its own. */
export function ClientOrdersCard({
  api,
  client,
  detail,
  amount,
  count,
  items,
  action,
  actionLabel,
  disabled,
  onAction,
  note,
  orders,
}: {
  api: BusinessApi;
  client: string;
  detail: string;
  amount: string;
  count: string;
  items: CardItem[];
  action?: string;
  actionLabel: string;
  disabled: boolean;
  onAction: () => void;
  /** Shown instead of, or above, the button: orders that cannot be handed over yet. */
  note?: string;
  orders: { id: string; text: string; amount: string; onPress: () => void }[];
}) {
  const [expanded, setExpanded] = useState(false);
  const off = useContext(OrdersBusy) || disabled;
  return (
    <View style={[styles.card, styles.body]}>
      <CardHead client={client} detail={detail} amount={amount} />
      <CardItems api={api} items={items} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={count + ' · ' + client}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => setExpanded(!expanded)}
        style={styles.orders}
      >
        <Text style={[styles.note, { flex: 1 }]}>{count}</Text>
        <Text aria-hidden style={styles.note}>
          {expanded ? '⌄' : '›'}
        </Text>
      </Pressable>
      {expanded &&
        orders.map((order) => (
          <Pressable
            key={order.id}
            accessibilityRole="button"
            accessibilityLabel={order.text + ' · ' + order.amount}
            accessibilityState={{ disabled: off }}
            disabled={off}
            onPress={order.onPress}
            style={styles.orders}
          >
            <Text style={[styles.product, { flex: 1 }]}>{order.text}</Text>
            <Text style={styles.note}>{order.amount} ›</Text>
          </Pressable>
        ))}
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: off }}
          disabled={off}
          onPress={onAction}
          style={[styles.action, off && { opacity: 0.6 }]}
        >
          <Text style={styles.actionText}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function OrderCard({
  api,
  client: rawClient,
  product: rawProduct,
  detail: rawDetail,
  label: rawLabel,
  photoId,
  items,
  amount,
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
  /** Everything in the order, when it is more than `product`. */
  items?: CardItem[];
  amount?: string;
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
        style={finished ? styles.row : styles.body}
      >
        {finished ? (
          <>
            <View style={[styles.info, fontScale >= 1.5 && { flexBasis: '100%' }]}>
              <Text style={styles.name}>{client}</Text>
              <Text style={styles.note}>{orderSummary([product, detail])}</Text>
            </View>
            <Text
              style={[styles.note, { fontWeight: '700' }, success && { color: colors.success }]}
            >
              {finished}
            </Text>
          </>
        ) : (
          <>
            <CardHead client={client} detail={detail} amount={amount} />
            <CardItems api={api} items={items ?? [{ name: product, photoId }]} />
            {action ? (
              <View style={[styles.action, (disabled || busy) && { opacity: 0.6 }]}>
                <Text style={styles.actionText}>{action}</Text>
              </View>
            ) : (
              children
            )}
          </>
        )}
      </Pressable>
    </View>
  );
}
const styles = themedStyles(() => ({
  tab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 6,
  },
  selected: { backgroundColor: colors.card },
  tabText: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.muted,
    maxWidth: '100%',
  },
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
  body: { padding: 14, gap: 12 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  amount: { fontSize: 16, fontWeight: '700', color: colors.ink },
  items: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 8 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
  },
  orders: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderColor: colors.line,
  },
  product: { fontSize: 15, color: colors.ink, flexShrink: 1, minWidth: 0 },
  note: { fontSize: 14, color: colors.muted, maxWidth: '100%' },
  action: {
    minWidth: 44,
    minHeight: 48,
    maxWidth: '100%',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  actionText: {
    maxWidth: '100%',
    fontSize: 16,
    fontWeight: '700',
    color: colors.onAccent,
    textAlign: 'center',
  },
}));
