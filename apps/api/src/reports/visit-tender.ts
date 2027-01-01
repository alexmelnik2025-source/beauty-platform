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

/** Service amount covered by vouchers redeemed before or during a split payment. */
export const splitVoucherService = (
  visit: Parameters<typeof voucherParts>[0] & { checkoutMethod: string | null },
) => {
  // A voucher-only checkout already puts the entire service under "other".
  if (visit.checkoutMethod === 'voucher') return 0;
  const { before, onService } = voucherParts(visit);
  return before + onService;
};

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

export type TenderMethod = PaymentMethod | 'unknown' | 'voucher' | 'bonus';
export interface TenderPart {
  method: TenderMethod;
  amount: number;
}

/** How the service and the products of a paid visit were paid, as far as one bill tells. */
export function visitParts(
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
  const by = (money: number, cash: number, voucher: number, bonus: number) => {
    const parts = new Map<TenderMethod, number>();
    for (const [method, amount] of [
      [visit.paymentMethod ?? 'unknown', money - cash],
      ['cash', cash],
      ['voucher', voucher],
      ['bonus', bonus],
    ] as const)
      if (amount > 0) parts.set(method, (parts.get(method) ?? 0) + amount);
    return [...parts].map(([method, amount]): TenderPart => ({ method, amount }));
  };
  // A voucher that pays the whole bill pays the products too.
  const all = visit.checkoutMethod === 'voucher';
  const serviceVoucher = all
    ? tender.service - visit.bonusServiceGrosze
    : tender.voucher - tender.productVoucher;
  return {
    service: by(
      serviceDue,
      serviceCash,
      serviceVoucher,
      Math.min(visit.bonusServiceGrosze, tender.service - serviceVoucher),
    ),
    products: by(
      tender.productTender,
      Math.min(tender.productTender, visit.splitCashGrosze - serviceCash),
      all ? tender.products - visit.bonusProductGrosze : tender.productVoucher,
      visit.bonusProductGrosze,
    ),
  };
}

/** Pays the amounts one after another, cash first: every part is used up exactly once. */
export function spreadParts(parts: TenderPart[], amounts: number[]): TenderPart[][] {
  const left = [...parts]
    .sort((a, b) => Number(b.method === 'cash') - Number(a.method === 'cash'))
    .map((part) => ({ ...part }));
  return amounts.map((amount) => {
    const own: TenderPart[] = [];
    for (const part of left) {
      const taken = Math.min(amount, part.amount);
      if (taken <= 0) continue;
      own.push({ method: part.method, amount: taken });
      part.amount -= taken;
      amount -= taken;
    }
    return own;
  });
}
