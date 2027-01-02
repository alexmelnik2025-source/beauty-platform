import { offerDiscount } from '../../../shared/offerPrice';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import type { ClientApi, Locale } from '../api';
import { withTax } from '../clientTax';
import type { Dictionary } from '../i18n';
import { marketPrice, salonCards } from '../shop';
import { Button, colors, Pressable, useProductSurface } from '../ui';
import { OldPrice } from './market/OldPrice';
import { ProductName, ProductPhoto } from './market/ProductCard';
import { useLargeText } from './useLargeText';
import { themedStyles } from '../theme';

/** The salon page goes on below the shop, so a long list opens only when asked. */
const FIRST = 6;

/** The salon's own products on its page, two in a row; what can be bought now comes first. */
export function SalonShop({
  shop,
  taxed,
  t,
  locale,
  onOpen,
}: {
  shop: Awaited<ReturnType<ClientApi['salonProducts']>>;
  /** A salon in the USA that adds sales tax on products. */
  taxed?: boolean;
  t: Dictionary;
  locale: Locale;
  onOpen: (id: string) => void;
}) {
  const large = useLargeText();
  const surface = useProductSurface();
  const [all, setAll] = useState(false);
  const cards = useMemo(
    () => salonCards(shop.products).sort((a, b) => Number(b.available) - Number(a.available)),
    [shop.products],
  );
  return (
    <>
      <View style={styles.grid}>
        {cards.slice(0, all ? undefined : FIRST).map((item) => {
          const price = withTax(
            marketPrice(item.priceGrosze, shop.currency, locale),
            taxed,
            locale,
          );
          const discount = offerDiscount(item, locale, (amount) =>
            marketPrice(amount, shop.currency, locale),
          );
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={[
                item.name,
                item.brand,
                price,
                discount?.reference,
                !item.available && t.shop.soldOut,
              ]
                .filter(Boolean)
                .join(', ')}
              style={({ pressed }) => [
                styles.card,
                large && { width: '100%' },
                pressed && { opacity: 0.6 },
              ]}
              onPress={() => onOpen(item.id)}
            >
              <View style={[styles.photo, surface]}>
                <ProductPhoto id={item.photoId} />
              </View>
              <ProductName expanded={large} name={item.name} />
              <OldPrice offer={{ ...item, currency: shop.currency }} locale={locale} />
              <Text style={styles.price}>{price}</Text>
              {!item.available && <Text style={styles.small}>{t.shop.soldOut}</Text>}
            </Pressable>
          );
        })}
      </View>
      {!all && cards.length > FIRST && (
        <Button
          kind="secondary"
          label={t.shop.all + ' (' + cards.length + ')'}
          a11yLabel={t.shop.title + ': ' + t.shop.all + ' (' + cards.length + ')'}
          onPress={() => setAll(true)}
        />
      )}
    </>
  );
}

const styles = themedStyles(() => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 14 },
  card: { width: '48%', gap: 3, justifyContent: 'flex-start' },
  photo: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 3,
  },
  price: { fontSize: 16, color: colors.ink },
  small: { fontSize: 14, color: colors.muted },
}));
