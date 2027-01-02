import type { Prisma, VatSetting } from '../generated/prisma/client';
import type { Paid } from './rate-steps';

/** Prices include VAT: 150.00 at 23% has 28.05 of it. Rates are in thousandths. */
export const vatOf = (grosze: number, permille: number): number =>
  Math.round((grosze * permille) / (1000 + permille));

/**
 * What a percent was taken of, for the screens that write it beside the full price: 'net' = the
 * amounts without VAT, 'mixed' = both in the period, undefined = the full price.
 */
export function payBase(paid: readonly Paid[]): 'net' | 'mixed' | undefined {
  const some = paid.filter((p) => p.gross !== 0);
  const net = some.filter((p) => p.base !== p.gross).length;
  if (!net) return undefined;
  return net === some.length ? 'net' : 'mixed';
}

/** The first saving of the rates applies to all the earlier days too. */
export const BEGINNING = '1970-01-01';

type Settings = Omit<VatSetting, 'locationId' | 'fromDate' | 'createdAt'>;

/** One day's rules: the single place where a price turns into the amount a percent is taken of. */
function dayRules(settings?: Settings) {
  const kind = (rate: number | null | undefined, net: boolean | undefined) => {
    const permille = settings?.vatPayer ? (rate ?? 0) : null;
    const vat = (gross: number) => (permille === null ? 0 : vatOf(gross, permille));
    const base = permille !== null && net ? ('net' as const) : ('gross' as const);
    return {
      permille,
      base,
      vat,
      paid: (gross: number): Paid => ({ gross, base: base === 'net' ? gross - vat(gross) : gross }),
    };
  };
  const services = kind(settings?.serviceVatPermille, settings?.serviceCommissionNet);
  const products = kind(settings?.productVatPermille, settings?.productCommissionNet);
  return { settings, services, products, service: services.paid, product: products.paid };
}
export type DayRules = ReturnType<typeof dayRules>;
export type VatHistory = (date: string) => DayRules;

/**
 * The VAT rules of a salon by its local day; without any row prices are taken in full. In the USA
 * there is none, even if the salon set it before it moved there.
 */
export async function vatHistory(
  db: Pick<Prisma.TransactionClient, 'vatSetting'>,
  locationId: string,
): Promise<VatHistory> {
  const rows = await db.vatSetting.findMany({
    where: { locationId, location: { country: { not: 'US' } } },
    orderBy: { fromDate: 'desc' },
  });
  const days = rows.map((row) => ({
    from: row.fromDate.toISOString().slice(0, 10),
    rules: dayRules(row),
  }));
  const unset = dayRules();
  return (date) => days.find((day) => day.from <= date)?.rules ?? unset;
}
