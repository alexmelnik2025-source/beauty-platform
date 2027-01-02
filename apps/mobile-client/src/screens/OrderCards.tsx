import { memo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { Locale, ShippingOrder } from '../api';
import { formatInstant, formatPrice } from '../format';
import { fill, type Dictionary } from '../i18n';
import { trackingLink } from '../shop';
import { colors, Pressable, useProductSurface } from '../ui';
import { ProductPhoto } from './market/ProductCard';
import { marketWords, productCount } from './marketWords';
import { isActive, orderCode, orderStages, orderWords, statusText } from './orderWords';
import { wrapText } from './profile/text';
import { carrierName, TrackingAction } from './ShippingOrders';
import { useLargeText } from './useLargeText';
import { themedStyles, useTheme } from '../theme';

type OrderProps = {
  order: ShippingOrder;
  t: Dictionary;
  locale: Locale;
  onOpen: (order: ShippingOrder) => void;
};

/** "2026-12-24" in the given zone: two moments on one salon day compare equal. */
const dayKey = (iso: string, timeZone?: string) =>
  formatInstant(iso, 'en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });

/** "Dziś o 16:10", or "3 stycznia o 16:10" for another day, by the salon's clock. */
export function pickupWhen(order: ShippingOrder, locale: Locale, now = Date.now()) {
  const { pickupAt, pickupTimezone: timeZone } = order;
  if (!pickupAt || !timeZone) return '';
  const w = orderWords[locale];
  const day = dayKey(pickupAt, timeZone);
  const time = formatInstant(pickupAt, locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (day === '—' || time === '—') return '';
  return fill(w.at, {
    day:
      day === dayKey(new Date(now).toISOString(), timeZone)
        ? w.today
        : formatInstant(pickupAt, locale, { timeZone, day: 'numeric', month: 'long' }),
    time,
  });
}

/** The day the order ended; older orders only know when they were due or placed. */
export function orderDay(order: ShippingOrder, locale: Locale, now = Date.now()) {
  const iso =
    (order.status === 'cancelled' ? order.cancelledAt : order.deliveredAt) ??
    order.pickupAt ??
    order.createdAt;
  if (!iso) return '';
  const timeZone = order.pickupTimezone || undefined;
  const year = (moment: string) => formatInstant(moment, 'en', { timeZone, year: 'numeric' });
  const text = formatInstant(iso, locale, {
    timeZone,
    day: 'numeric',
    month: 'long',
    ...(year(iso) !== year(new Date(now).toISOString()) ? { year: 'numeric' as const } : {}),
  });
  return text === '—' ? '' : text;
}

const pieces = (order: ShippingOrder, locale: Locale) =>
  productCount(
    locale,
    order.items.reduce((sum, item) => sum + item.quantity, 0),
  );
const names = (order: ShippingOrder) =>
  order.items.map((item) => item.name + ' × ' + item.quantity).join(', ');
const spoken = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(', ');

/** The order being prepared or waiting: what to do now, and the code to show. */
export const CurrentOrder = memo(function CurrentOrder({ order, t, locale, onOpen }: OrderProps) {
  useTheme();
  const large = useLargeText();
  const surface = useProductSurface();
  const w = orderWords[locale];
  const title =
    order.pickupAt && order.status === 'accepted' ? w.collect : statusText(order, locale, t);
  const due = pickupWhen(order, locale);
  const place = order.salonName ?? marketWords[locale].courier;
  const total = formatPrice(order.totalGrosze, order.currency, locale);
  const code = orderCode(order.id);
  const { labels, step } = orderStages(order, locale, t);
  const tracking = trackingLink(order.carrier, order.trackingNumber);
  return (
    <View style={s.current}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken([title, due, place, names(order), w.code + ' ' + code, total])}
        onPress={() => onOpen(order)}
        style={({ pressed }) => [s.body, pressed && { opacity: 0.7 }]}
      >
        <View style={[s.top, large && s.stacked]}>
          <View style={[s.photo, surface]}>
            <ProductPhoto id={order.items[0]?.photoId ?? null} />
          </View>
          <View style={large ? s.wide : s.grow}>
            <Text style={s.title}>{title}</Text>
            {!!due && <Text style={s.light}>{due}</Text>}
            <Text style={s.light}>{place}</Text>
            {order.items.length > 1 && <Text style={s.light}>{pieces(order, locale)}</Text>}
          </View>
        </View>
        <View style={[s.stages, large && s.stacked]}>
          {labels.map((label, i) => (
            <View key={label} style={large ? s.wide : s.stage}>
              <View style={[s.bar, i <= step && s.barOn]} />
              <Text
                style={[
                  s.stageText,
                  i <= step && { color: colors.onHero },
                  !large && { textAlign: (['left', 'center', 'right'] as const)[i] },
                ]}
              >
                {label}
              </Text>
            </View>
          ))}
        </View>
        <View style={s.codeBox}>
          <View style={s.grow}>
            <Text style={s.muted}>{w.code}</Text>
            <Text style={s.code}>{code}</Text>
          </View>
          <Text style={s.total}>{total}</Text>
        </View>
      </Pressable>
      {order.status === 'shipped' && (
        <View style={s.codeBox}>
          <View style={s.grow}>
            <Text style={s.text}>
              {carrierName(order.carrier, t)} {order.trackingNumber}
            </Text>
            {tracking && order.trackingNumber && (
              <TrackingAction url={tracking} number={order.trackingNumber} t={t} />
            )}
          </View>
        </View>
      )}
    </View>
  );
});

/** A finished order: where, when, how it ended and the photos of what was in it. */
export const PastOrder = memo(function PastOrder({
  order,
  t,
  locale,
  onOpen,
  action,
}: OrderProps & { action?: ReactNode }) {
  useTheme();
  const surface = useProductSurface();
  const place = order.salonName ?? marketWords[locale].courier;
  const day = orderDay(order, locale);
  const status = statusText(order, locale, t);
  const total = formatPrice(order.totalGrosze, order.currency, locale);
  const cancelled = order.status === 'cancelled';
  const card = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken([place, day, status, names(order), total])}
      onPress={() => onOpen(order)}
      style={({ pressed }) => pressed && { opacity: 0.6 }}
    >
      <View style={action ? s.inside : s.past}>
        <View style={s.head}>
          <View style={s.place}>
            <Text style={s.name}>{place}</Text>
            {!!day && <Text style={s.muted}>{day}</Text>}
          </View>
          <Text style={[s.badge, cancelled ? s.cancelled : s.done]}>{status}</Text>
        </View>
        <View style={s.photos}>
          {order.items.map((item, i) => (
            <View key={item.productId ?? i} style={[s.photo, s.framed, surface]}>
              <ProductPhoto id={item.photoId ?? null} />
            </View>
          ))}
        </View>
        <View style={s.foot}>
          <Text style={s.muted}>{pieces(order, locale)}</Text>
          <Text style={s.total}>{total}</Text>
        </View>
      </View>
    </Pressable>
  );
  // The button stays beside the card that opens the order, never inside it.
  return action ? (
    <View style={s.past}>
      {card}
      {action}
    </View>
  ) : (
    card
  );
});

/** The current orders first, then the finished ones; each group keeps the server's order. */
export function orderGroups(orders: ShippingOrder[]) {
  const current = orders.filter(isActive);
  return { rows: [...current, ...orders.filter((o) => !isActive(o))], current: current.length };
}

const s = themedStyles(() => ({
  current: { backgroundColor: colors.hero, borderRadius: 24, padding: 16, gap: 14 },
  body: { gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  wide: { width: '100%', gap: 4 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 0, gap: 2 },
  photo: { width: 84, height: 84, borderRadius: 14, overflow: 'hidden' },
  framed: { borderWidth: 1, borderColor: colors.line },
  title: { ...wrapText, color: colors.onHero, fontSize: 20, fontWeight: '700' },
  light: { ...wrapText, color: colors.heroMuted, fontSize: 15 },
  stages: { flexDirection: 'row', gap: 5 },
  stage: { flexGrow: 1, flexShrink: 1, flexBasis: 0, gap: 6 },
  bar: { height: 5, borderRadius: 3, backgroundColor: colors.heroLine },
  barOn: { backgroundColor: colors.onHero },
  stageText: { ...wrapText, fontSize: 13, color: colors.heroQuiet },
  codeBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.card,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  code: { ...wrapText, fontSize: 22, fontWeight: '800', letterSpacing: 2, color: colors.ink },
  text: { ...wrapText, fontSize: 15, color: colors.ink },
  muted: { ...wrapText, fontSize: 15, color: colors.muted },
  total: { ...wrapText, fontSize: 17, fontWeight: '700', color: colors.ink },
  inside: { gap: 14 },
  past: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
    gap: 14,
  },
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  place: { flexShrink: 1, gap: 2 },
  name: { ...wrapText, fontSize: 17, fontWeight: '700', color: colors.ink },
  badge: {
    ...wrapText,
    fontSize: 14,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    overflow: 'hidden',
  },
  cancelled: { color: colors.danger, backgroundColor: colors.dangerSurface },
  done: { color: colors.success, backgroundColor: colors.successSurface },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  foot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
}));
