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
  const serviceVoucher = all ? tender.service - visit.bonusServiceGrosze : tender.voucher;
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
      all ? tender.products - visit.bonusProductGrosze : 0,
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
