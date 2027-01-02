import { lineMoney, paymentList, type DayLine, type DayPay } from './day-net';
import type { DayMoneyResponse, DayNet, DayReport } from './reports.responses';
import type { DayRules } from './vat';
import type { TenderMethod, TenderPart } from './visit-tender';

type Row = DayReport['staff'][number]['rows'][number];

/** A visit that took place and nobody has paid for. */
export interface OpenVisit {
  id: string;
  at: number;
  time: string;
  staff: { id: string; displayName: string };
  customerId: string | null;
  customerName: string | null;
  note: string | null;
  items: { name: string; quantity: number }[];
  amount: number;
}

const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
const tendersOf = (line: DayLine): TenderPart[] =>
  line.tenders ??
  (line.gross ? [{ method: line.methods[0] ?? 'unknown', amount: line.gross }] : []);

/** Every line of the day goes to its specialist, or to the sales without one: exactly once. */
export function dayReport(day: {
  summary: DayMoneyResponse;
  lines: DayLine[];
  pays: DayPay[];
  /** Specialists paid by steps: one percent would not explain their amount. */
  stepped: Set<string>;
  rules: DayRules;
  currency: string;
  settles: boolean;
  net: DayNet | null;
  open: OpenVisit[];
  shifts?: { id: string; name: string; settled: boolean; settledAt: string | null }[];
  /** Whether the caller must not learn whose visit a product was sold at. */
  hidden: (visitStaffUserId: string | null) => boolean;
}): DayReport {
  const { summary, lines, net } = day;
  const moneyOf = lineMoney(day.rules, lines, day.pays);

  function payments(own: DayLine[]) {
    const sums = new Map<TenderMethod, number>();
    for (const { method, amount } of own.flatMap(tendersOf))
      sums.set(method, (sums.get(method) ?? 0) + amount);
    return paymentList(sums);
  }

  function part(own: DayLine[], topUp = 0) {
    const money = own.map(moneyOf);
    return {
      revenueGrosze: total(own.map((line) => line.gross)),
      payments: payments(own),
      vatGrosze: net?.vatPayer ? total(money.map((line) => line.tax)) : null,
      purchaseCostGrosze: net && total(own.map((line) => line.cost ?? 0)),
      productsWithoutCost:
        net &&
        total(
          own.filter((l) => l.kind === 'product' && l.cost === null).map((line) => line.quantity),
        ),
      netGrosze: net && total(money.map((line) => line.net)) - topUp,
    };
  }

  /** One row for a visit with everything sold at it, one for each product sold elsewhere. */
  function rows(own: DayLine[], staffId?: string, open: OpenVisit[] = []): Row[] {
    const list: { at: number; row: Row }[] = [];
    const visits = new Map<string, Row>();
    // The service names the visit; the products sold at it come after.
    const ordered = [...own].sort(
      (a, b) => Number(a.kind === 'product') - Number(b.kind === 'product'),
    );
    for (const line of ordered) {
      const { from = { kind: 'counter', customerName: null } as const } = line;
      const item = { name: line.name, quantity: line.quantity };
      const methods = tendersOf(line).map((tender) => tender.method);
      const visit = from.kind === 'visit' ? from : null;
      const known = staffId && visit && visits.get(visit.correctionId ?? visit.visitId);
      if (known) {
        if (!visit?.correctionId) known.items.push(item);
        known.amountGrosze += line.gross;
        known.methods = [...new Set([...known.methods, ...methods])];
        continue;
      }
      const hidden = visit && day.hidden(visit.staffUserId);
      const row: Row = {
        id: line.id,
        visitId: hidden ? null : (visit?.visitId ?? null),
        source: from.kind,
        time: line.time,
        customer: hidden || !('customerName' in from) ? null : from.customerName,
        items: [item],
        amountGrosze: line.gross,
        methods,
        paid: true,
        note: visit?.staffId === staffId ? (visit?.note ?? null) : null,
      };
      if (visit) visits.set(visit.correctionId ?? visit.visitId, row);
      list.push({ at: line.at, row });
    }
    for (const visit of open)
      list.push({
        at: visit.at,
        row: {
          id: visit.id,
          visitId: visit.id,
          source: 'visit',
          time: visit.time,
          customer: visit.customerName,
          items: visit.items.map(({ name, quantity }) => ({ name, quantity })),
          amountGrosze: visit.amount,
          methods: [],
          paid: false,
          note: visit.note,
        },
      });
    return list.sort((a, b) => a.at - b.at || (a.row.id < b.row.id ? -1 : 1)).map(({ row }) => row);
  }

  /** People and visits; somebody without a client card counts for each visit. */
  function counts(own: DayLine[], open: OpenVisit[]) {
    const people = new Set(open.map((visit) => visit.customerId ?? visit.id));
    let services = open.length;
    for (const { kind, from } of own) {
      if (kind !== 'service' || from?.kind !== 'visit' || from.correctionId) continue;
      services++;
      people.add(from.customerId ?? from.visitId);
    }
    return { clients: people.size, services };
  }

  const people = new Map<string, string>();
  for (const { id, name } of summary.staff) people.set(id, name);
  for (const { staff } of day.open) people.set(staff.id, staff.displayName);
  for (const { id, name } of day.shifts ?? []) people.set(id, name);
  const staff = [...people]
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([id, name]): DayReport['staff'][number] => {
      const own = lines.filter((line) => line.staff?.id === id);
      const open = day.open.filter((visit) => visit.staff.id === id);
      const row = summary.staff.find((person) => person.id === id);
      const shift = day.shifts?.find((person) => person.id === id);
      const topUp = row?.monthTopUpGrosze ?? 0;
      const services = row?.commissionGrosze ?? 0;
      const products = row?.productCommissionGrosze ?? 0;
      return {
        id,
        name,
        ...counts(own, open),
        ...part(own, topUp),
        commissionGrosze: services + products,
        serviceCommissionGrosze: services - topUp,
        servicePercent: day.stepped.has(id) ? null : (row?.commissionPercent ?? null),
        serviceBase: row?.commissionBase,
        productCommissionGrosze: products,
        productPercent: row?.productCommissionPercent ?? null,
        productBase: row?.productCommissionBase,
        monthTopUpGrosze: topUp,
        tipsGrosze: row?.tipsGrosze ?? 0,
        payoutGrosze: row?.payoutGrosze ?? 0,
        settled: shift ? shift.settled : null,
        settledAt: shift?.settledAt ?? null,
        rows: rows(own, id, open),
      };
    });

  const nobody = lines.filter((line) => !line.staff);
  const of = (kind: DayLine['kind']) =>
    total(lines.filter((line) => line.kind === kind).map((line) => line.gross));
  return {
    date: summary.date,
    currency: day.currency,
    scope: summary.scope,
    settles: day.settles,
    ...counts(lines, day.open),
    revenueGrosze: total(lines.map((line) => line.gross)),
    payments: payments(lines),
    servicesGrosze: of('service'),
    productsGrosze: of('product'),
    ...(summary.salesTaxGrosze !== undefined ? { salesTaxGrosze: summary.salesTaxGrosze } : {}),
    commissionGrosze: total(staff.map((person) => person.commissionGrosze)),
    staff,
    sale: nobody.length
      ? {
          ...part(nobody),
          quantity: total(nobody.map((line) => line.quantity)),
          rows: rows(nobody),
        }
      : null,
    net,
  };
}
