import type { PaymentMethod } from '../generated/prisma/client';

/**
 * What the vouchers of `checkout` left to pay in another way. A part noted before the payment
 * ("Zapłać bonem") covers only the service; the one taken with the payment covers the products too.
 */
function voucherParts(visit: {
  priceGrosze: number;
  discountGrosze: number;
  bonusServiceGrosze: number;
  voucherUses: { amountGrosze: number; checkout: boolean }[];
}) {
  const sum = (checkout: boolean) =>
    visit.voucherUses.reduce((s, use) => s + (use.checkout === checkout ? use.amountGrosze : 0), 0);
  const service = Math.max(0, visit.priceGrosze - visit.discountGrosze);
  const before = Math.min(service, sum(false));
  const serviceDue = Math.max(0, service - before - visit.bonusServiceGrosze);
  const taken = sum(true);
  return { service, before, serviceDue, taken, onService: Math.min(taken, serviceDue) };
}

/** The part of the service paid with a voucher together with another method, in one payment. */
export const splitVoucherService = (
  visit: Parameters<typeof voucherParts>[0] & { checkoutMethod: string | null },
) => (visit.checkoutMethod === 'voucher' ? 0 : voucherParts(visit).onService);

/** The portion of a paid visit received at the till, excluding tips and prepaid tender. */
export function visitTender(visit: {
  checkoutMethod?: string | null;
  priceGrosze: number;
  discountGrosze: number;
  bonusServiceGrosze: number;
  bonusProductGrosze: number;
  voucherUses: { amountGrosze: number; checkout: boolean }[];
  productSales: { quantity: number; unitPriceGrosze: number }[];
}) {
  const { service, before, serviceDue, taken, onService } = voucherParts(visit);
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
      productVoucher: 0,
      voucher: service + products - bonus,
      bonus,
      received: 0,
    };
  const productDue = products - visit.bonusProductGrosze;
  const productVoucher = Math.min(taken - onService, productDue);
  const productTender = productDue - productVoucher;
  const voucher = before + onService + productVoucher;
  const received = serviceDue - onService + productTender;
  return { service, products, productTender, productVoucher, voucher, bonus, received };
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
      all ? tender.service > visit.bonusServiceGrosze : tender.voucher > tender.productVoucher,
      visit.bonusServiceGrosze,
      serviceDue,
      serviceCash,
    ),
    products: by(
      all ? tender.products > visit.bonusProductGrosze : tender.productVoucher > 0,
      visit.bonusProductGrosze,
      tender.productTender,
      visit.splitCashGrosze - serviceCash,
    ),
  };
}
