import { useEffect, useEffectEvent, useState, type ComponentProps } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { addressWords } from '../../locales/marketAddress';
import { ApiError, type ShopProduct } from '../../api';
import { markOfferSoldOut } from '../../shop';
import { errorText } from '../../errors';
import { Button, ErrorText } from '../../ui';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { marketCard } from './marketStock';
import { hasCompleteOffers } from './ProductCard';
import { MarketProduct } from './MarketProduct';

// Never fall back to a list or basket snapshot for a general Market card, even on a 404.
export function MarketCard({
  id,
  country,
  soldOut,
  onRefresh,
  onAdd,
  onDelivery,
  ...props
}: Omit<ComponentProps<typeof MarketProduct>, 'product' | 'onAdd' | 'onDelivery'> & {
  id: string;
  soldOut: Set<string>;
  onRefresh: (id: string, card?: ShopProduct) => void;
  country?: string;
  onAdd: (card: ShopProduct, offer: ShopProduct['offers'][number]) => void;
  onDelivery: (card: ShopProduct, offer: ShopProduct['offers'][number]) => void;
}) {
  const { api, t } = props;
  const [product, setProduct] = useState<ShopProduct>();
  const [failure, setFailure] = useState<unknown>();
  const [attempt, retry] = useState(0);
  const refresh = useEffectEvent(onRefresh);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailure(undefined);
    withNetworkTimeout(marketCard(api, id, signal, country)).then(
      (card) => {
        if (signal.aborted) return;
        if (
          !hasCompleteOffers(card.offers) ||
          card.offers.some(
            (offer) =>
              typeof offer.available !== 'boolean' ||
              (offer.variantLabel != null && typeof offer.variantLabel !== 'string'),
          )
        ) {
          setFailure(new Error('Incomplete product offers'));
          return;
        }
        setProduct(card);
        refresh(id, card);
      },
      (error) => {
        if (signal.aborted) return;
        setFailure(error);
        if (error instanceof ApiError && error.status === 404) refresh(id);
        controller.abort();
      },
    );
    return () => controller.abort();
  }, [api, id, country, attempt]);

  if (product) {
    let current = product;
    for (const offer of product.offers)
      if (soldOut.has(offer.productId)) current = markOfferSoldOut(current, offer.productId);
    return (
      <MarketProduct
        {...props}
        product={current}
        onAdd={(offer) => onAdd(current, offer)}
        onDelivery={(offer) => onDelivery(current, offer)}
      />
    );
  }
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Button kind="link" label={t.shop.backToShop} onPress={props.onBack} />
      {failure ? (
        <>
          <ErrorText>
            {failure instanceof ApiError && failure.status === 404
              ? addressWords[props.locale].unavailableItems
              : errorText(failure, t)}
          </ErrorText>
          <Button label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel={t.loading} />
      )}
    </View>
  );
}
