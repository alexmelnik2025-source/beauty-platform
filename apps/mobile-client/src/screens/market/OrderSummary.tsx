import { useContext } from 'react';
import { useMarketPrice } from '../../clientMarket';
import type { Locale, ShippingOrder } from '../../api';
import { fill } from '../../i18n';
import { basketParts } from '../../locales/basketParts';
import type { SellerOrder } from '../../shop';
import { ErrorText } from '../../ui';
import type { useProductLock } from '../VisitProductsCard';
import { BasketFooter } from './BasketFooter';
import { DockContext, Docked } from './dock';

export type CartCheckout = {
  order: SellerOrder;
  lock: ReturnType<typeof useProductLock>;
  /** The client looks at the other way to receive the order; this form only keeps its state. */
  hidden?: boolean;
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
  busy,
  submit,
  notice,
  hidden = false,
}: {
  order: SellerOrder;
  locale: Locale;
  delivery?: boolean;
  label: string;
  disabled: boolean;
  busy?: boolean;
  submit: () => void;
  notice?: string;
  hidden?: boolean;
}) {
  const marketPrice = useMarketPrice();
  const docked = useContext(DockContext);
  const words = basketParts[locale];
  const price = (amount: number) => marketPrice(amount, order.offer.currency, locale);
  const fee = delivery ? order.fee : 0;
  const freeFrom = order.offer.freeShippingFromGrosze;
  return (
    <Docked hidden={hidden}>
      <BasketFooter
        inCard={!docked}
        delivery={
          delivery
            ? {
                label:
                  fee > 0 && freeFrom != null
                    ? fill(words.freeFrom, { price: price(freeFrom) })
                    : words.delivery,
                amount: fee > 0 ? price(fee) : words.free,
              }
            : undefined
        }
        total={{
          label: delivery ? words.onDelivery : words.atSalon,
          amount: price(order.subtotal + fee),
        }}
        hint={notice ? <ErrorText>{notice}</ErrorText> : undefined}
        label={label}
        disabled={disabled}
        busy={busy}
        onPress={submit}
      />
    </Docked>
  );
}
