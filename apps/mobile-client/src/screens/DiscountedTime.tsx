import { useSingleTap } from './profile/useSingleTap';
import { useLargeText } from './useLargeText';
import { Text } from 'react-native';
import type { Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { themedStyles } from '../theme';

export function timeDiscount(percent: number | null) {
  return percent !== null && Number.isInteger(percent) && percent > 0 && percent <= 100
    ? `−${percent}%`
    : null;
}

export function DiscountedTime({
  time,
  percent,
  listPrice,
  labels,
  disabled,
  onPress,
}: {
  time: string;
  percent: number;
  listPrice?: string;
  labels: Pick<Dictionary['visit'], 'price' | 'discount'>;
  disabled: boolean;
  onPress: () => void;
}) {
  const large = useLargeText();
  const press = useSingleTap(onPress);
  const discount = timeDiscount(percent);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        time,
        listPrice && `${labels.price} ${listPrice}`,
        discount && `${labels.discount} ${discount}`,
      ]
        .filter(Boolean)
        .join(' · ')}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={press}
      style={large ? [styles.slot, styles.wide] : styles.slot}
    >
      <Text style={styles.label}>{discount ? `${time} · ${discount}` : time}</Text>
      {listPrice ? (
        <Text style={discount ? styles.listPrice : styles.price}>{listPrice}</Text>
      ) : null}
    </Pressable>
  );
}

const price = () =>
  ({ maxWidth: '100%', textAlign: 'center', color: colors.muted, fontSize: 12 }) as const;
const styles = themedStyles(() => ({
  wide: { width: '100%' },
  slot: {
    minHeight: 44,
    minWidth: 44,
    flexShrink: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    maxWidth: '100%',
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    maxWidth: '100%',
    textAlign: 'center',
    color: colors.ink,
    fontWeight: '600',
    fontSize: 14,
  },
  price: price(),
  listPrice: { ...price(), textDecorationLine: 'line-through' },
}));
