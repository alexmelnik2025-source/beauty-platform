import { useMarketPrice } from '../../clientMarket';
import { Platform, Text, type TextStyle } from 'react-native';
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
  const { compareAtPriceGrosze, priceGrosze } = offer;
  if (
    compareAtPriceGrosze == null ||
    !Number.isSafeInteger(compareAtPriceGrosze) ||
    !Number.isSafeInteger(priceGrosze) ||
    priceGrosze < 0 ||
    compareAtPriceGrosze <= priceGrosze
  )
    return null;
  return (
    <Text
      accessible={false}
      aria-hidden={true}
      style={{
        ...(Platform?.OS === 'web' && ({ overflowWrap: 'anywhere' } as TextStyle)),
        textDecorationLine: 'line-through',
        color: colors.muted,
      }}
    >
      {marketPrice(compareAtPriceGrosze, offer.currency, locale)}
    </Text>
  );
}
