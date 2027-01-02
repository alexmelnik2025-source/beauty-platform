import { Platform, Text, type TextStyle } from 'react-native';
import { offerDiscount } from '../../../../shared/offerPrice';
import type { Locale, ShopOffer } from '../../api';
import { useMarketPrice } from '../../clientMarket';
import { colors } from '../../ui';

export function OldPrice({
  offer,
  locale,
}: {
  offer: Pick<
    ShopOffer,
    'compareAtPriceGrosze' | 'lowestPrice30dGrosze' | 'currency' | 'priceGrosze'
  >;
  locale: Locale;
}) {
  const marketPrice = useMarketPrice();
  const discount = offerDiscount(offer, locale, (amount) =>
    marketPrice(amount, offer.currency, locale),
  );
  if (!discount) return null;
  const style: TextStyle = {
    ...(Platform?.OS === 'web' && ({ overflowWrap: 'anywhere' } as TextStyle)),
    color: colors.muted,
  };
  return (
    <>
      <Text
        accessible={false}
        aria-hidden={true}
        style={{ ...style, textDecorationLine: 'line-through' }}
      >
        {discount.previous}
      </Text>
      <Text style={style}>{discount.reference}</Text>
    </>
  );
}
