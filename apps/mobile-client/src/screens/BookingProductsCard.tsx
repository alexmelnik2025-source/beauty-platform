import { Platform, Image, StyleSheet, Text, View } from 'react-native';
import type { Locale } from '../api';
import type { BookingProducts } from '../bookingProducts';
import { API_URL } from '../config';
import { formatPrice } from '../format';
import { fill } from '../i18n';
import { Button, Card, colors, Pressable } from '../ui';
import { bookingProductsWords } from './bookingProductsWords';

export function BookingProductsCard({
  items,
  locale,
  selected,
  disabled,
  toggle,
}: {
  items: BookingProducts;
  locale: Locale;
  selected: string[];
  disabled: boolean;
  toggle: (id: string) => void;
}) {
  const words = bookingProductsWords[locale];
  const single = items.products.length === 1;
  return (
    <Card>
      <Text role="heading" aria-level={2} style={styles.title}>
        {single ? fill(words.one, { name: items.products[0]!.name }) : words.many}
      </Text>
      {items.products.map((p) => {
        const price = formatPrice(p.priceGrosze, items.currency, locale);
        const checked = selected.includes(p.id);
        const details = (
          <>
            {p.photoId && (
              <Image
                source={{ uri: `${API_URL}/v1/public/photos/${p.photoId}` }}
                style={styles.photo}
              />
            )}
            <View style={styles.details}>
              {!single && <Text style={styles.title}>{p.name}</Text>}
              <Text style={styles.price}>{price}</Text>
            </View>
          </>
        );
        return single ? (
          <View key={p.id} role="group" accessibilityLabel={p.name} style={styles.row}>
            {details}
            <Button
              kind="secondary"
              disabled={disabled}
              label={checked ? words.remove : words.add}
              a11yLabel={
                Platform.OS === 'web'
                  ? undefined
                  : [checked ? words.remove : words.add, p.name, price].join(', ')
              }
              onPress={() => toggle(p.id)}
            />
          </View>
        ) : (
          <Pressable
            key={p.id}
            role="checkbox"
            aria-checked={checked}
            accessibilityState={{ checked, disabled }}
            accessibilityLabel={`${p.name}, ${price}`}
            disabled={disabled}
            onPress={() => toggle(p.id)}
            style={styles.row}
          >
            {details}
            <View style={[styles.box, checked && styles.checked]}>
              {checked && <Text style={styles.mark}>✓</Text>}
            </View>
          </Pressable>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  details: { flexGrow: 1, flexShrink: 1, flexBasis: 88, minWidth: 0 },
  price: { color: colors.ink, fontSize: 15 },
  photo: { width: 48, height: 48, borderRadius: 8 },
  box: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.ink, borderColor: colors.ink },
  mark: { color: colors.card, fontSize: 14, fontWeight: '700' },
});
