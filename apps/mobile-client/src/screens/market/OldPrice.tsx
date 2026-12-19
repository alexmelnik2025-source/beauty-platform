import { Text } from 'react-native';
import type { Locale, ShopOffer } from '../../api';
import { colors } from '../../ui';
import { marketPrice } from '../../shop';
export function OldPrice({
  offer,
  locale,
}: {
  offer: Pick<ShopOffer, 'compareAtPriceGrosze' | 'currency' | 'priceGrosze'>;
  locale: Locale;
}) {
  if (!offer.compareAtPriceGrosze || offer.compareAtPriceGrosze <= offer.priceGrosze) return null;
  return (
    <Text style={{ textDecorationLine: 'line-through', color: colors.muted }}>
      {marketPrice(offer.compareAtPriceGrosze, offer.currency, locale)}
    </Text>
  );
}
