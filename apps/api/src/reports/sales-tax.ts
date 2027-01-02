import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import type { Prisma } from '../generated/prisma/client';
import { localToday } from '../scheduling/time';

/** Only salons in the USA add sales tax on top of their prices. Elsewhere VAT is inside them. */
export const addsSalesTax = (location: { country: string }) => location.country === 'US';

/** A salon has one of the two: VAT inside its prices, or sales tax on top of them. */
export const taxNotInCountry = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'TAX_NOT_IN_COUNTRY',
    'Salons in the USA have sales tax, all others VAT',
  );

/** Thousandths of a percent: 8.875 % = 8875. */
export const ratePercent = (rate: number) => rate / 1000;
export const percentRate = (percent: number) => Math.round(percent * 1000);

/** Rounded half up to a whole cent, in whole numbers: 8.875 % of 24.00 is 2.13. */
export const taxOf = (grosze: number, rate: number): number =>
  Math.floor((Math.max(0, grosze) * rate + 50_000) / 100_000);

export interface TaxRates {
  serviceTaxRate: number;
  productTaxRate: number;
}
type TaxHistory = (date: string) => TaxRates;

/** The rates of a salon by its local day, 0 until the owner sets them; null outside the USA. */
export async function salesTaxHistory(
  db: Pick<Prisma.TransactionClient, 'salesTaxSetting'>,
  location: { id: string; country: string },
): Promise<TaxHistory | null> {
  if (!addsSalesTax(location)) return null;
  const rows = await db.salesTaxSetting.findMany({
    where: { locationId: location.id },
    orderBy: { fromDate: 'desc' },
  });
  return (date) => {
    const row = rows.find((r) => r.fromDate.toISOString().slice(0, 10) <= date);
    return { serviceTaxRate: row?.serviceRate ?? 0, productTaxRate: row?.productRate ?? 0 };
  };
}

/** What a client reads "plus tax" beside: a salon in the USA with a rate set for it. */
export async function plusTax(
  db: Parameters<typeof salesTaxHistory>[0],
  location: { id: string; country: string; timezone: string },
) {
  const rates = (await salesTaxHistory(db, location))?.(localToday(Date.now(), location.timezone));
  return { services: !!rates?.serviceTaxRate, products: !!rates?.productTaxRate };
}

export interface TaxedBill {
  priceGrosze: number;
  discountGrosze: number;
  bonusServiceGrosze: number;
  bonusProductGrosze: number;
  /** Held for this visit: it will pay for the service once the client has come. */
  reservedBonusGrosze?: number;
}

/**
 * The tax of a whole bill: services and products apart, each rounded once. Discounts and bonuses
 * make the taxed amount smaller, a gift voucher is a means of payment and does not.
 */
export function billTax(rates: TaxRates, bill: TaxedBill, productsGrosze: number) {
  const services =
    bill.priceGrosze -
    bill.discountGrosze -
    bill.bonusServiceGrosze -
    (bill.reservedBonusGrosze ?? 0);
  return {
    ...rates,
    serviceTaxGrosze: taxOf(services, rates.serviceTaxRate),
    productTaxGrosze: taxOf(productsGrosze - bill.bonusProductGrosze, rates.productTaxRate),
  };
}
export type BillTax = ReturnType<typeof billTax>;

/** What a visit keeps about its tax while it is not paid. */
export const NO_TAX = {
  serviceTaxGrosze: 0,
  productTaxGrosze: 0,
  serviceTaxRate: null,
  productTaxRate: null,
} as const;

interface StoredTax {
  paidAt: Date | null;
  serviceTaxGrosze: number;
  productTaxGrosze: number;
  serviceTaxRate: number | null;
  productTaxRate: number | null;
}

/** The tax of a visit: what was taken with the payment, before it what the bill would have now. */
export function visitTax(
  history: TaxHistory | null,
  date: string,
  visit: TaxedBill & StoredTax,
  productsGrosze: number,
): BillTax | null {
  if (!history) return null;
  if (!visit.paidAt) return billTax(history(date), visit, productsGrosze);
  const { serviceTaxGrosze, productTaxGrosze, serviceTaxRate, productTaxRate } = visit;
  return {
    serviceTaxGrosze,
    productTaxGrosze,
    serviceTaxRate: serviceTaxRate ?? 0,
    productTaxRate: productTaxRate ?? 0,
  };
}

export const sumTax = (tax: { serviceTaxGrosze: number; productTaxGrosze: number } | null) =>
  tax ? tax.serviceTaxGrosze + tax.productTaxGrosze : 0;

/**
 * A product joined or left the bill of a visit that is already paid: its tax follows, by the rate
 * the visit was paid with. The caller holds the row of the visit.
 */
export async function retaxProducts(
  tx: Prisma.TransactionClient,
  appointmentId: string,
  productTaxRate: number | null,
) {
  if (productTaxRate === null) return;
  const visit = await tx.appointment.findUniqueOrThrow({
    where: { id: appointmentId },
    select: {
      bonusProductGrosze: true,
      productSales: { select: { quantity: true, unitPriceGrosze: true } },
    },
  });
  const products = visit.productSales.reduce((sum, p) => sum + p.quantity * p.unitPriceGrosze, 0);
  await tx.appointment.update({
    where: { id: appointmentId },
    data: { productTaxGrosze: taxOf(products - visit.bonusProductGrosze, productTaxRate) },
  });
}

/** Sales tax taken in a period, by the days the reports count the sales on. */
export async function salesTaxCollected(
  db: Prisma.TransactionClient,
  location: { id: string; country: string },
  period: { gte: Date; lt: Date },
) {
  if (!addsSalesTax(location)) return undefined;
  const locationId = location.id;
  const [visits, sales, orders, posted, changes] = await Promise.all([
    db.appointment.aggregate({
      where: {
        locationId,
        status: 'completed',
        paidAt: { not: null },
        startAt: period,
        paymentCorrections: { none: {} },
      },
      _sum: { serviceTaxGrosze: true, productTaxGrosze: true },
    }),
    db.counterSale.aggregate({
      where: { locationId, cancelledAt: null, createdAt: period },
      _sum: { productTaxGrosze: true },
    }),
    db.shopOrder.aggregate({
      where: { locationId, status: 'delivered', deliveredAt: period },
      _sum: { productTaxGrosze: true },
    }),
    // A visit refunded in a later month keeps its tax; the refund counts on its own day.
    db.visitPaymentCorrection.findMany({
      where: { locationId, appointment: { startAt: period } },
      orderBy: { version: 'asc' },
      distinct: ['appointmentId'],
      select: { serviceTaxGrosze: true, productTaxGrosze: true },
    }),
    db.visitPaymentCorrection.findMany({
      where: { locationId, recordedAt: period },
      select: { refunded: true, serviceTaxGrosze: true, productTaxGrosze: true },
    }),
  ]);
  const corrected = (key: 'serviceTaxGrosze' | 'productTaxGrosze') =>
    posted.reduce((sum, bill) => sum + bill[key], 0) +
    changes.reduce((sum, bill) => sum + (bill.refunded ? -bill[key] : bill[key]), 0);
  const servicesGrosze = (visits._sum.serviceTaxGrosze ?? 0) + corrected('serviceTaxGrosze');
  const productsGrosze = [visits, sales, orders].reduce(
    (sum, part) => sum + (part._sum.productTaxGrosze ?? 0),
    corrected('productTaxGrosze'),
  );
  return { servicesGrosze, productsGrosze, totalGrosze: servicesGrosze + productsGrosze };
}

const money = (what: string) =>
  z.number().int().describe(`${what}, in hundredths of the salon currency`);

export const salesTaxCollectedSchema = z
  .strictObject({
    servicesGrosze: money('On services'),
    productsGrosze: money('On products'),
    totalGrosze: money('Together'),
  })
  .describe(
    'Only for a salon in the USA: sales tax collected, also with gift vouchers. The state’s money: in no revenue, average, commission or bonus',
  );

export const ratePercentSchema = z.number();
const percent = (what: string) =>
  ratePercentSchema.describe(`${what} in percent, up to three decimals (8.875); 0 = not taxed`);

/** The tax lines of a visit: percents and amounts. */
export const visitTaxFields = {
  servicePercent: percent('The rate on services'),
  productPercent: percent('The rate on products'),
  serviceTaxGrosze: money('Tax on the services'),
  productTaxGrosze: money('Tax on the products'),
};
export const taxFields = (tax: BillTax) => ({
  servicePercent: ratePercent(tax.serviceTaxRate),
  productPercent: ratePercent(tax.productTaxRate),
  serviceTaxGrosze: tax.serviceTaxGrosze,
  productTaxGrosze: tax.productTaxGrosze,
});

/** The tax of a sale of products only. `totalGrosze` is what the client pays. */
export const productTaxSchema = z.strictObject({
  percent: percent('The rate on products'),
  taxGrosze: money('Sales tax, added on top'),
  totalGrosze: money('What the client pays: the products with the tax'),
});
export const productTax = (productsGrosze: number, rate: number, taxGrosze: number) => ({
  percent: ratePercent(rate),
  taxGrosze,
  totalGrosze: productsGrosze + taxGrosze,
});
