import type { PaymentMethod } from '../generated/prisma/client';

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

type Tender = PaymentMethod | 'unknown' | 'voucher' | 'bonus';

/** How the service and the products of a paid visit were paid, as far as one bill tells. */
export function visitMethods(
  visit: {
    checkoutMethod: string | null;
    paymentMethod: PaymentMethod | null;
    splitCashGrosze: number;
    bonusServiceGrosze: number;
    bonusProductGrosze: number;
  },
  tender: ReturnType<typeof visitTender>,
) {
  // Match the till: split cash covers the service first, then the products.
  const serviceDue = tender.received - tender.productTender;
  const serviceCash = Math.min(serviceDue, visit.splitCashGrosze);
  const all = visit.checkoutMethod === 'voucher' && tender.voucher > 0;
  const by = (voucher: boolean, bonus: number, money: number, cash: number) => {
    const methods: Tender[] = [];
    if (money > cash) methods.push(visit.paymentMethod ?? 'unknown');
    if (cash > 0 && !methods.includes('cash')) methods.push('cash');
    if (voucher) methods.push('voucher');
    if (bonus) methods.push('bonus');
    return methods;
  };
  return {
    service: by(
      all ? tender.service > visit.bonusServiceGrosze : tender.voucher > 0,
      visit.bonusServiceGrosze,
      serviceDue,
      serviceCash,
    ),
    products: by(
      all && tender.products > visit.bonusProductGrosze,
      visit.bonusProductGrosze,
      tender.productTender,
      visit.splitCashGrosze - serviceCash,
    ),
  };
}
