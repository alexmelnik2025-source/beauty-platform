/** The portion of a paid visit received at the till, excluding tips and prepaid tender. */
export function visitTender(visit: {
  checkoutMethod?: string | null;
  priceGrosze: number;
  discountGrosze: number;
  bonusServiceGrosze: number;
  bonusProductGrosze: number;
  voucherUses: { amountGrosze: number }[];
  productSales: { quantity: number; unitPriceGrosze: number }[];
}) {
  const service = Math.max(0, visit.priceGrosze - visit.discountGrosze);
  const voucher = Math.min(
    service,
    visit.voucherUses.reduce((sum, use) => sum + use.amountGrosze, 0),
  );
  const products = visit.productSales.reduce(
    (sum, sale) => sum + sale.quantity * sale.unitPriceGrosze,
    0,
  );
  const bonus = visit.bonusServiceGrosze + visit.bonusProductGrosze;
  if (visit.checkoutMethod === 'voucher')
    return {
      service,
      products,
      productTender: 0,
      voucher: service + products - bonus,
      bonus,
      received: 0,
    };
  const productTender = products - visit.bonusProductGrosze;
  const received = Math.max(0, service - voucher - visit.bonusServiceGrosze) + productTender;
  return { service, products, productTender, voucher, bonus, received };
}
