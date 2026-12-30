import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Locale, MarketBasket } from '../../api';
import { useMarketPrice } from '../../clientMarket';
import { fill, type Dictionary } from '../../i18n';
import { acceptedText, basketParts } from '../../locales/basketParts';
import { basketWords } from '../../locales/basketWords';
import { baseName, cartText, marketText } from '../../shop';
import { Button, colors, Pressable } from '../../ui';
import { PickupPicker } from '../PickupTime';
import { useLargeText } from '../useLargeText';
import { pickupMoment, TimeRow } from './BasketFooter';
import { ProductPhoto } from './ProductCard';
import type { SharedBasketView } from './useSharedBasket';

type Copy = { locale: Locale; t: Dictionary };
type Reason = MarketBasket['unavailable'][number]['reason'];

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
  sizes?: ReactNode;
  onOpen?: () => void;
  onChange: (next: (quantity: number) => number) => void;
};

function Line({ line, salon, locale, busy }: PartLineProps) {
  const large = useLargeText();
  const labels = cartText[locale];
  const { quantity } = line;
  const description = [line.name, line.details, salon].filter(Boolean).join(', ');
  const step = (label: string, symbol: string, delta: 1 | -1) => {
    const disabled = busy || quantity + delta > 999;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label + ': ' + description}
        disabled={disabled}
        accessibilityState={{ disabled }}
        style={[styles.step, delta > 0 && { alignItems: 'flex-end' }, disabled && { opacity: 0.5 }]}
        onPress={() => line.onChange((now) => now + delta)}
      >
        <Text allowFontScaling={false} style={styles.symbol}>
          {symbol}
        </Text>
      </Pressable>
    );
  };
  const product = (
    <>
      <View style={styles.photo}>
        <ProductPhoto id={line.photoId} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>{line.name}</Text>
        {!!line.details && <Text style={styles.small}>{line.details}</Text>}
        <Text style={styles.price}>{line.price}</Text>
      </View>
    </>
  );
  const productStyle = [styles.product, large && { flexBasis: '100%' as const }];
  const productLabel = description + ', ' + line.price;
  return (
    <View style={styles.line}>
      {line.onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={productLabel}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={line.onOpen}
          style={productStyle}
        >
          {product}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={productLabel} style={productStyle}>
          {product}
        </View>
      )}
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
      {!!line.sizes && <View style={{ flexBasis: '100%' }}>{line.sizes}</View>}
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
  /** Left out where the bar with the button already names the sum. */
  due?: string;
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
      {props.due !== undefined && <Row label={basketParts[locale].due} value={props.due} />}
    </View>
  );
}

function Pickup({ part, shared, locale, t }: PickupProps) {
  const { slug, name } = part.salon;
  const { at, timezone, lapsed } = part.pickup;
  const [picked, pick] = useState('');
  const refused = shared.badPickup?.slug === slug ? shared.badPickup.attempt : 0;
  // The new time is shown at once; the server's answer decides.
  const time = (shared.busy && picked) || at;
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
          <TimeRow
            locale={locale}
            salon={name}
            value={time ? pickupMoment(time, timezone, locale) : undefined}
            expanded={expanded}
            disabled={shared.ordering}
            onPress={onPress}
          />
        )}
      />
    </View>
  );
}
type PickupProps = Copy & { part: MarketBasket['parts'][number]; shared: SharedBasketView };

export function SharedParts({
  shared,
  single,
  onOpen,
  locale,
  t,
}: Copy & {
  shared: SharedBasketView;
  /** The only salon of the basket: its sum is the total below. */
  single: boolean;
  onOpen: (cardId: string, marketOfferId: string) => void;
}) {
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
          due={single ? undefined : price(part.subtotalGrosze)}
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
  divider: { borderTopWidth: 1, borderColor: colors.soft, marginTop: 12 },
});
