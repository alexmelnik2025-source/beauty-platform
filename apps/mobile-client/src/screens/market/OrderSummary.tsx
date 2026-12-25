import { useMarketPrice } from '../../clientMarket';
import { Text, View, StyleSheet } from 'react-native';
import type { Locale, ShippingOrder } from '../../api';
import { cartText, type SellerOrder } from '../../shop';
import { colors, ErrorText, Pressable } from '../../ui';
import type { useProductLock } from '../VisitProductsCard';

export type CartCheckout = {
  order: SellerOrder;
  lock: ReturnType<typeof useProductLock>;
  onDone: (order: ShippingOrder) => void;
  onSoldOut?: () => void;
  /** Reads current prices and stock; false when the client must look at the basket again. */
  confirm: (delivery: boolean, repeated?: boolean) => Promise<boolean>;
  /** A product of this order is sold out, so it cannot be placed. */
  soldOut: boolean;
  notice?: string;
};

export function OrderSummary({
  order,
  locale,
  delivery,
  label,
  disabled,
  submit,
  notice,
}: {
  order: SellerOrder;
  locale: Locale;
  delivery?: boolean;
  label: string;
  disabled: boolean;
  submit: () => void;
  notice?: string;
}) {
  const marketPrice = useMarketPrice();
  const words = cartText[locale];
  const price = (amount: number) => marketPrice(amount, order.offer.currency, locale);
  const fee = delivery ? order.fee : 0;
  return (
    <View style={{ gap: 8 }}>
      {!!notice && <ErrorText>{notice}</ErrorText>}
      <View style={styles.row}>
        <Text>{words.products}</Text>
        <Text>{price(order.subtotal)}</Text>
      </View>
      <View style={styles.row}>
        <Text>{delivery ? words.delivery : words.collection}</Text>
        <Text>{delivery ? price(fee) : words.free}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.total}>{words.total}</Text>
        <Text style={styles.total}>{price(order.subtotal + fee)}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={submit}
        style={({ pressed }) => [styles.submit, (pressed || disabled) && { opacity: 0.6 }]}
      >
        <Text style={styles.label}>{label}</Text>
      </Pressable>
      <Text style={styles.hint}>{words.noVisit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 4 },
  total: { fontWeight: '700', fontSize: 19 },
  submit: {
    backgroundColor: colors.ink,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 32,
    marginTop: 4,
  },
  label: { fontSize: 16, fontWeight: '700', textAlign: 'center', color: colors.card },
  hint: { fontSize: 13, textAlign: 'center', color: colors.muted },
});
