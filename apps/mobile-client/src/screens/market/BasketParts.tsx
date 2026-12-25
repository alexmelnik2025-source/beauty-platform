import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { addDays, todayIn, type Locale, type MarketBasket } from '../../api';
import { useMarketPrice } from '../../clientMarket';
import { formatInstant } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import { acceptedText, basketParts, totalLabel } from '../../locales/basketParts';
import { basketWords } from '../../locales/basketWords';
import { baseName, cartText, marketText } from '../../shop';
import { Button, colors, Pressable } from '../../ui';
import { PickupPicker } from '../PickupTime';
import { useLargeText } from '../useLargeText';
import { ProductPhoto } from './ProductCard';
import type { SharedBasketView } from './useSharedBasket';

type Copy = { locale: Locale; t: Dictionary };
type Reason = MarketBasket['unavailable'][number]['reason'];

/** "сегодня, 16:30", on the salon's clock. */
export function pickupMoment(at: string, timeZone: string, locale: Locale, now = new Date()) {
  const time = formatInstant(at, locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const today = todayIn(timeZone, now);
  const date = todayIn(timeZone, new Date(at));
  const words = basketParts[locale];
  const day =
    date === today
      ? words.today
      : date === addDays(today, 1)
        ? words.tomorrow
        : formatInstant(at, locale, { timeZone, weekday: 'short', day: 'numeric', month: 'short' });
  return day + ', ' + time;
}

function Salon({ name, address }: { name: string; address: ReactNode }) {
  return (
    <View style={styles.salon}>
      <View style={styles.logo} accessible={false} aria-hidden>
        <Text allowFontScaling={false} style={styles.letter}>
          {Array.from(name)[0]}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text role="heading" aria-level={2} style={styles.name}>
          {name}
        </Text>
        {typeof address === 'string' ? <Text style={styles.small}>{address}</Text> : address}
      </View>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View accessible style={styles.sum}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

export type PartLine = {
  id: string;
  name: string;
  details: string;
  photoId: string | null;
  quantity: number;
  price: string;
  warning?: string;
  onOpen?: () => void;
  onChange: (next: (quantity: number) => number) => void;
};

function Line({ line, salon, locale, busy }: PartLineProps) {
  const large = useLargeText();
  const labels = cartText[locale];
  const { quantity } = line;
  const description = [line.name, line.details, salon].filter(Boolean).join(', ');
  const step = (label: string, symbol: string, delta: 1 | -1) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label + ': ' + description}
      disabled={busy || quantity + delta > 999}
      style={[styles.step, delta > 0 && { alignItems: 'flex-end' }]}
      onPress={() => line.onChange((now) => now + delta)}
    >
      <Text allowFontScaling={false} style={styles.symbol}>
        {symbol}
      </Text>
    </Pressable>
  );
  return (
    <View style={styles.line}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={description + ', ' + line.price}
        disabled={busy || !line.onOpen}
        onPress={line.onOpen}
        style={[styles.product, large && { flexBasis: '100%' }]}
      >
        <View style={styles.photo}>
          <ProductPhoto id={line.photoId} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{line.name}</Text>
          {!!line.details && <Text style={styles.small}>{line.details}</Text>}
          <Text style={styles.price}>{line.price}</Text>
        </View>
      </Pressable>
      <View style={[styles.stepper, large && { width: 150 }]}>
        <View style={styles.pill} />
        {step(quantity === 1 ? marketText[locale].remove : labels.decrease, '−', -1)}
        {step(labels.increase, '+', 1)}
        <View pointerEvents="none" style={styles.quantity}>
          <Text aria-live="polite" style={styles.value}>
            {quantity}
          </Text>
        </View>
      </View>
      {!!line.warning && <Text style={styles.warning}>{line.warning}</Text>}
    </View>
  );
}
type PartLineProps = { line: PartLine; salon: string; locale: Locale; busy: boolean };

/** One salon of the basket: where, what, when and how much is paid there. */
export function PartCard(props: {
  locale: Locale;
  salon: string;
  address: ReactNode;
  lines: PartLine[];
  busy: boolean;
  due: string;
  children?: ReactNode;
}) {
  const { locale, salon, lines, busy } = props;
  return (
    <View style={styles.card}>
      <Salon name={salon} address={props.address} />
      {lines.map((line) => (
        <Line key={line.id} line={line} salon={salon} locale={locale} busy={busy} />
      ))}
      {props.children}
      <Row label={basketParts[locale].due} value={props.due} />
    </View>
  );
}

function Pickup({ part, shared, locale, t }: PickupProps) {
  const words = basketParts[locale];
  const { slug, name } = part.salon;
  const { at, timezone, lapsed } = part.pickup;
  const [picked, pick] = useState('');
  const refused = shared.badPickup?.slug === slug ? shared.badPickup.attempt : 0;
  // The new time is shown at once; the server's answer decides.
  const time = (shared.busy && picked) || at;
  const label = time ? words.pickup : words.when;
  const value = time ? pickupMoment(time, timezone, locale) : words.choose;
  return (
    <View style={{ gap: 8 }}>
      <PickupPicker
        key={refused + ':' + lapsed}
        slug={slug}
        locale={locale}
        t={t}
        busy={shared.ordering}
        pickupAt={time ?? ''}
        expired={refused > 0 || lapsed}
        initialOpen={refused > 0}
        onChange={(next) => {
          if (!next) return;
          pick(next);
          void shared.actions.pickup(slug, next);
        }}
        row={({ expanded, onPress }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[label, value, name].join(', ')}
            accessibilityState={{ expanded, disabled: shared.ordering }}
            aria-expanded={expanded}
            disabled={shared.ordering}
            onPress={onPress}
            style={styles.time}
          >
            <Text style={{ fontSize: 14.5, color: colors.ink }}>{label}</Text>
            <Text aria-live="polite" style={[styles.price, { marginLeft: 'auto' }]}>
              {value} ›
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}
type PickupProps = Copy & { part: MarketBasket['parts'][number]; shared: SharedBasketView };

export function SharedParts({
  shared,
  onOpen,
  locale,
  t,
}: Copy & { shared: SharedBasketView; onOpen: (cardId: string, marketOfferId: string) => void }) {
  const marketPrice = useMarketPrice();
  const { basket, actions, ordering } = shared;
  if (!basket) return null;
  const price = (amount: number) => marketPrice(amount, basket.currency ?? '', locale);
  return (
    <>
      {basket.parts.map((part) => (
        <PartCard
          key={part.salon.slug}
          locale={locale}
          salon={part.salon.name}
          address={[part.salon.addressLine, part.salon.city].filter(Boolean).join(', ')}
          busy={ordering}
          due={price(part.subtotalGrosze)}
          lines={part.items.map((item) => ({
            id: item.marketOfferId,
            name: baseName(item.name, item.variantLabel ?? undefined),
            details: [item.brand, item.variantLabel].filter(Boolean).join(' · '),
            photoId: item.photoId,
            quantity: item.quantity,
            price: price(item.totalGrosze),
            warning:
              item.previousPriceGrosze === null
                ? undefined
                : fill(basketWords[locale].priceChanged, {
                    before: price(item.previousPriceGrosze),
                    now: price(item.priceGrosze),
                  }),
            onOpen: item.catalogProductId
              ? () => onOpen(item.catalogProductId!, item.marketOfferId)
              : undefined,
            onChange: (next) => void actions.change(item.marketOfferId, next),
          }))}
        >
          <Pickup part={part} shared={shared} locale={locale} t={t} />
        </PartCard>
      ))}
      {basket.unavailable.length > 0 && (
        <View style={styles.card}>
          <Text role="heading" aria-level={2} style={styles.name}>
            {basketParts[locale].unavailable}
          </Text>
          {basket.unavailable.map((item) => (
            <View key={item.marketOfferId} style={{ marginTop: 10, gap: 2 }}>
              <Text style={styles.title}>
                {item.name} × {item.quantity}
              </Text>
              <Text style={styles.small}>{item.salon}</Text>
              <Text style={styles.warning}>{reasonText(item.reason, locale, t)}</Text>
              <View style={{ alignItems: 'flex-start', marginLeft: -8 }}>
                <Button
                  kind="link"
                  disabled={ordering}
                  label={marketText[locale].remove}
                  a11yLabel={marketText[locale].remove + ': ' + item.name + ', ' + item.salon}
                  onPress={() => void actions.change(item.marketOfferId, () => 0)}
                />
              </View>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

function reasonText(reason: Reason, locale: Locale, t: Dictionary) {
  const words = basketParts[locale];
  if (reason === 'sold_out') return t.shop.soldOut;
  if (reason === 'not_enough_stock') return words.notEnough;
  if (reason === 'seller_unavailable') return words.closed;
  return reason === 'market_unavailable' ? words.foreign : words.gone;
}

export function noticeText(code: string, locale: Locale, t: Dictionary) {
  const words = basketParts[locale];
  if (code === 'BASKET_FULL') return words.full;
  if (code === 'OUT_OF_STOCK') return words.notEnough;
  if (code === 'GONE') return words.gone;
  if (code === 'PICKUP_TIME_REQUIRED') return words.chooseTime;
  return code === 'ORDER_TOO_LARGE' ? t.error.generic : words.changed;
}

/** The bar under the basket: one total and one button for every salon. */
export function BasketFooter(props: {
  locale: Locale;
  total?: { salons: number; amount: string };
  hint?: string;
  label: string;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const { total, disabled = false, busy = false } = props;
  return (
    <View style={[styles.footer, !total && { paddingTop: 13 }]}>
      {total && (
        <View accessible style={styles.sum}>
          <Text style={styles.label}>{totalLabel(props.locale, total.salons)}</Text>
          <Text style={styles.total}>{total.amount}</Text>
        </View>
      )}
      {!!props.hint && <Text style={styles.label}>{props.hint}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{ disabled, busy }}
        aria-busy={busy}
        disabled={disabled || busy}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.go,
          disabled && { backgroundColor: '#d9d9d6' },
          (pressed || busy) && { opacity: 0.6 },
        ]}
      >
        <Text style={[styles.goText, disabled && { color: colors.muted }]}>{props.label}</Text>
      </Pressable>
    </View>
  );
}

/** What was ordered: a card per salon with its time and the sum paid there. */
export function AcceptedOrder({
  order,
  locale,
}: {
  order: NonNullable<SharedBasketView['order']>;
  locale: Locale;
}) {
  const marketPrice = useMarketPrice();
  const words = basketParts[locale];
  // Two sellers at one salon are two parts, collected in one visit to it.
  const salons = new Map<string, (typeof order.parts)[number]>();
  for (const part of order.parts) {
    const same = salons.get(part.salonSlug);
    salons.set(
      part.salonSlug,
      same ? { ...same, totalGrosze: same.totalGrosze + part.totalGrosze } : part,
    );
  }
  return (
    <View>
      <Text role="status" style={[styles.label, { lineHeight: 21, marginBottom: 12 }]}>
        {acceptedText(locale, salons.size)}
      </Text>
      <View style={{ gap: 12 }}>
        {Array.from(salons, ([slug, part]) => (
          <View key={slug} style={styles.card}>
            <Salon name={part.salonName} address={part.salonAddress} />
            <View style={styles.divider} />
            {!!part.pickupAt && !!part.pickupTimezone && (
              <Row
                label={words.collect}
                value={pickupMoment(part.pickupAt, part.pickupTimezone, locale)}
              />
            )}
            <View style={{ marginTop: -4 }}>
              <Row
                label={words.payment}
                value={marketPrice(part.totalGrosze, part.currency, locale)}
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const quiet = '#f1f1ef';
const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  salon: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: { color: colors.card, fontWeight: '700', fontSize: 15 },
  name: { fontSize: 15.5, fontWeight: '700', color: colors.ink },
  small: { fontSize: 13, color: colors.muted },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  product: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 14.5, fontWeight: '600', color: colors.ink },
  photo: { width: 42, height: 48, borderRadius: 6, overflow: 'hidden' },
  price: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  // Drawn 36 high like a small control, while each half stays a full-size target.
  stepper: { width: 92, minHeight: 44, flexDirection: 'row' },
  pill: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 4,
    bottom: 4,
    borderRadius: 18,
    backgroundColor: quiet,
  },
  step: { flex: 1, justifyContent: 'center', alignItems: 'flex-start' },
  symbol: { width: 32, textAlign: 'center', fontSize: 19, color: colors.ink },
  quantity: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  warning: { flexBasis: '100%', fontSize: 13, color: colors.danger },
  time: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    gap: 6,
    backgroundColor: quiet,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  sum: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 8,
    marginTop: 12,
  },
  label: { flexShrink: 1, fontSize: 15, color: colors.muted },
  value: { fontSize: 15, fontWeight: '700', color: colors.ink },
  total: { fontSize: 20, fontWeight: '700', color: colors.ink },
  divider: { borderTopWidth: 1, borderColor: colors.soft, marginTop: 12 },
  footer: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderColor: '#dddddd',
    paddingHorizontal: 18,
    paddingBottom: 24,
    gap: 12,
  },
  go: {
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goText: { fontSize: 17, fontWeight: '700', textAlign: 'center', color: colors.card },
});
