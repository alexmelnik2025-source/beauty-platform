import type { DayNet, DaySummary } from './reports.responses';
import type { DayRules } from './vat';

type Kind = 'service' | 'product';
type Method = DaySummary['payments'][number]['method'];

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
}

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

const add = (values: number[]) => values.reduce((a, b) => a + b, 0);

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
  },
  rules: DayRules,
  lines: DayLine[],
  pays: DayPay[],
): DayNet {
  const earned = new Map<DayLine, { commission: number; permille: number | null }>();
  for (const pay of pays) {
    const own = lines.filter((l) => l.kind === pay.kind && l.staff?.id === pay.staffId);
    const parts = allocate(
      pay.commission,
      pay.shares.map((share) => share.weight),
    );
    own.forEach((line, i) =>
      earned.set(line, { commission: parts[i]!, permille: pay.shares[i]!.permille }),
    );
  }

  function category(kind: Kind) {
    const { permille, base, vat } = kind === 'service' ? rules.services : rules.products;
    const own = lines.filter((line) => line.kind === kind).sort((a, b) => b.at - a.at);
    const rows = own.map((line) => {
      const tax = vat(line.gross);
      const pay = earned.get(line);
      const commission = pay?.commission ?? 0;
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
        commissionPercent: pay?.permille == null ? null : pay.permille / 10,
        commissionGrosze: commission,
        purchaseCostGrosze: line.cost,
        netGrosze: line.gross - tax - commission - (line.cost ?? 0),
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
    payments: [...day.payments]
      .filter(([, amountGrosze]) => amountGrosze !== 0)
      .map(([method, amountGrosze]) => ({ method, amountGrosze }))
      .sort(
        (a, b) =>
          Number(a.method === 'unknown') - Number(b.method === 'unknown') ||
          b.amountGrosze - a.amountGrosze,
      ),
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
  };
}
