import type { DayNet, DaySummary } from './reports.responses';
import type { DayRules } from './vat';
import type { TenderPart } from './visit-tender';

type Kind = 'service' | 'product';
type Method = DaySummary['payments'][number]['method'];

/** Where a line comes from, for the lists of the day report. */
export type LineSource =
  | {
      kind: 'visit';
      visitId: string;
      correctionId?: string;
      /** The specialist of the visit, who may not be the seller. */
      staffId: string;
      staffUserId: string | null;
      /** What the staff noted about its payment. */
      note: string | null;
      customerId: string | null;
      customerName: string | null;
    }
  | { kind: 'pickup' | 'courier' }
  | { kind: 'counter'; customerName: string | null };

/** One paid visit or product sale, as the day summary counts it. */
export interface DayLine {
  kind: Kind;
  id: string;
  name: string;
  quantity: number;
  at: number;
  time: string;
  staff: { id: string; displayName: string } | null;
  methods: Method[];
  gross: number;
  /** What the specialist's percent is taken from. */
  base: number;
  /** Purchase cost, already without VAT; null = not written with the sale. Services have none. */
  cost: number | null;
  /** How `gross` was paid, adding up to it; left out = wholly by the first of `methods`. */
  tenders?: TenderPart[];
  /** Left out = sold over the counter to somebody from the street. */
  from?: LineSource;
}

export const isCorrection = (line: DayLine) =>
  line.from?.kind === 'visit' && !!line.from.correctionId;

/** What one specialist earned on services or products of the day: rounded once, as it is paid. */
export interface DayPay {
  staffId: string;
  kind: Kind;
  /** Without the month's top-up. */
  commission: number;
  /** For each of their lines, in order: the unrounded pay in thousandths, and its percent. */
  shares: { weight: number; permille: number | null }[];
}

/** Splits `total` by weight in whole grosze that add up to it: largest remainders first. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const exact = weights.map((weight) => (total * weight) / sum);
  const parts = exact.map(Math.floor);
  const missing = total - parts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((value, i) => ({ i, rest: value - parts[i]! }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order.slice(0, missing)) parts[i]!++;
  return parts;
}

/** The product tax of every bill, split over its lines by their amounts. */
export function splitTax(lines: { bill: string; tax: number; amount: number }[]): number[] {
  const bills = new Map<string, number[]>();
  lines.forEach(({ bill }, i) => bills.set(bill, [...(bills.get(bill) ?? []), i]));
  const result = lines.map(() => 0);
  for (const own of bills.values()) {
    const parts = allocate(
      lines[own[0]!]!.tax,
      own.map((i) => lines[i]!.amount),
    );
    own.forEach((i, n) => (result[i] = parts[n]!));
  }
  return result;
}

/** Only the methods used, most money first; "unknown" comes last. */
export const paymentList = (payments: Map<Method, number>) =>
  [...payments]
    .filter(([, amountGrosze]) => amountGrosze !== 0)
    .map(([method, amountGrosze]) => ({ method, amountGrosze }))
    .sort(
      (a, b) =>
        Number(a.method === 'unknown') - Number(b.method === 'unknown') ||
        b.amountGrosze - a.amountGrosze,
    );

const add = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** The money of each line; the pay of a specialist is split so that the parts add up to it. */
export function lineMoney(rules: DayRules, lines: DayLine[], pays: DayPay[]) {
  const earned = new Map<DayLine, { commission: number; permille: number | null }>();
  for (const pay of pays) {
    const own = lines.filter(
      (l) => l.kind === pay.kind && l.staff?.id === pay.staffId && !isCorrection(l),
    );
    const parts = allocate(
      pay.commission,
      pay.shares.map((share) => share.weight),
    );
    own.forEach((line, i) =>
      earned.set(line, { commission: parts[i]!, permille: pay.shares[i]!.permille }),
    );
  }
  return (line: DayLine) => {
    const { vat } = line.kind === 'service' ? rules.services : rules.products;
    const tax = vat(line.gross);
    const pay = earned.get(line);
    const commission = pay?.commission ?? 0;
    return {
      tax,
      commission,
      permille: pay?.permille ?? null,
      net: line.gross - tax - commission - (line.cost ?? 0),
    };
  };
}

/** "Чистыми салону": the money of a day, from its lines, so every detail adds up to the total. */
export function dayNet(
  day: {
    date: string;
    currency: string;
    tips: number;
    vouchersSold: number;
    deliveryFees: number;
    monthTopUp: number;
    payments: Map<Method, number>;
    salesTax?: number;
  },
  rules: DayRules,
  lines: DayLine[],
  pays: DayPay[],
): DayNet {
  const moneyOf = lineMoney(rules, lines, pays);

  function category(kind: Kind) {
    const { permille, base } = kind === 'service' ? rules.services : rules.products;
    const own = lines.filter((line) => line.kind === kind).sort((a, b) => b.at - a.at);
    const rows = own.map((line) => {
      const { tax, commission, permille: rate, net } = moneyOf(line);
      return {
        id: line.id,
        name: line.name,
        quantity: line.quantity,
        time: line.time,
        staffName: line.staff?.displayName ?? null,
        methods: line.methods,
        grossGrosze: line.gross,
        vatGrosze: permille === null ? null : tax,
        withoutVatGrosze: permille === null ? null : line.gross - tax,
        commissionPercent: rate === null ? null : rate / 10,
        commissionGrosze: commission,
        purchaseCostGrosze: line.cost,
        netGrosze: net,
      };
    });
    const gross = add(rows.map((r) => r.grossGrosze));
    const tax = add(rows.map((r) => r.vatGrosze ?? 0));
    const commission = add(rows.map((r) => r.commissionGrosze));
    const cost = add(rows.map((r) => r.purchaseCostGrosze ?? 0));
    const topUp = kind === 'service' ? day.monthTopUp : 0;
    // One percent only when it explains the whole amount.
    const percents = new Set(
      rows.filter((r) => r.grossGrosze !== 0).map((r) => r.commissionPercent),
    );
    return {
      grossGrosze: gross,
      vatPercent: permille === null ? null : permille / 10,
      vatGrosze: permille === null ? null : tax,
      withoutVatGrosze: permille === null ? null : gross - tax,
      commissionBase: base,
      commissionPercent: percents.size === 1 ? [...percents][0]! : null,
      commissionGrosze: commission,
      monthTopUpGrosze: topUp,
      purchaseCostGrosze: cost,
      netGrosze: gross - tax - commission - topUp - cost,
      lines: rows,
    };
  }

  const services = category('service');
  const products = category('product');
  const both = (pick: (c: typeof services) => number) => pick(services) + pick(products);
  return {
    date: day.date,
    currency: day.currency,
    vatConfigured: !!rules.settings,
    vatPayer: rules.settings?.vatPayer ?? null,
    revenueGrosze: both((c) => c.grossGrosze),
    payments: paymentList(day.payments),
    vatGrosze: rules.settings?.vatPayer ? both((c) => c.vatGrosze ?? 0) : null,
    commissionGrosze: both((c) => c.commissionGrosze),
    monthTopUpGrosze: day.monthTopUp,
    purchaseCostGrosze: products.purchaseCostGrosze,
    productsWithoutCost: add(
      lines.filter((l) => l.kind === 'product' && l.cost === null).map((l) => l.quantity),
    ),
    netGrosze: both((c) => c.netGrosze),
    services,
    products,
    tipsGrosze: day.tips,
    vouchersSoldGrosze: day.vouchersSold,
    deliveryFeesGrosze: day.deliveryFees,
    ...(day.salesTax !== undefined ? { salesTaxGrosze: day.salesTax } : {}),
  };
}
