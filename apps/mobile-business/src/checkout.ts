import { parseTip } from './tip';

export function checkoutAmounts(
  service: number,
  products: number,
  discount: string,
  prepaid: number,
  tip: 0 | 5 | 10 | string,
) {
  const rebate = parseTip(discount);
  const net = service - (rebate ?? 0);
  const due = net - prepaid + products;
  const gratuity =
    typeof tip === 'number' ? Math.round((Math.max(0, net) * tip) / 100) : parseTip(tip);
  return {
    net,
    due,
    discount: rebate,
    tip: gratuity,
    total: due + (gratuity ?? 0),
    validDiscount: rebate !== null && net >= prepaid,
  };
}
