import { useMarketPrice } from '../../clientMarket';
import { Text } from 'react-native';
import type { Locale, ShopOffer } from '../../api';
import { colors } from '../../ui';
export function OldPrice({
  offer,
  locale,
}: {
  offer: Pick<ShopOffer, 'compareAtPriceGrosze' | 'currency' | 'priceGrosze'>;
  locale: Locale;
}) {
  const marketPrice = useMarketPrice();
  if (!offer.compareAtPriceGrosze || offer.compareAtPriceGrosze <= offer.priceGrosze) return null;
  return (
    <Text
      accessible={false}
      aria-hidden={true}
      style={{ textDecorationLine: 'line-through', color: colors.muted }}
    >
      {marketPrice(offer.compareAtPriceGrosze, offer.currency, locale)}
    </Text>
  );
}
