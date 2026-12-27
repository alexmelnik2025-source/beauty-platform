import type { Page } from '@playwright/test';
import type { DayNet, DayReport } from '../../mobile-business/src/api';
import { auditBase } from './audit-business';

/** A made-up salon day whose parts are all added up from its single visits and sales. */
type Person = DayReport['staff'][number];
type Row = Person['rows'][number];
type Method = Row['methods'][number];
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);
const vatOf = (gross: number, percent: number) => Math.round((gross * percent) / (100 + percent));

function paymentsOf(rows: Row[]): DayReport['payments'] {
  const methods = new Map<Method, number>();
  for (const row of rows)
    if (row.paid)
      methods.set(row.methods[0]!, (methods.get(row.methods[0]!) ?? 0) + row.amountGrosze);
  return [...methods]
    .map(([method, amountGrosze]) => ({ method, amountGrosze }))
    .sort((a, b) => b.amountGrosze - a.amountGrosze);
}

export const visitRow = (
  id: string,
  time: string,
  customer: string | null,
  service: string,
  amountGrosze: number,
  method: Method | null,
  note: string | null = null,
): Row => ({
  id,
  visitId: id,
  source: 'visit',
  time,
  customer,
  items: [{ name: service, quantity: 1 }],
  amountGrosze,
  methods: method ? [method] : [],
  note,
  paid: !!method,
});

export function personOf(
  id: string,
  name: string,
  rows: Row[],
  settled: string | null | undefined,
  tipsGrosze = 0,
): Person {
  const paid = rows.filter((row) => row.paid);
  const revenueGrosze = sum(paid.map((row) => row.amountGrosze));
  const vatGrosze = sum(paid.map((row) => vatOf(row.amountGrosze, 8)));
  const commissionGrosze = revenueGrosze / 2;
  return {
    id,
    name,
    revenueGrosze,
    payments: paymentsOf(rows),
    vatGrosze,
    purchaseCostGrosze: 0,
    productsWithoutCost: 0,
    netGrosze: revenueGrosze - vatGrosze - commissionGrosze,
    clients: new Set(rows.map((row) => row.customer ?? row.id)).size,
    services: rows.length,
    commissionGrosze,
    serviceCommissionGrosze: commissionGrosze,
    servicePercent: 50,
    productCommissionGrosze: 0,
    productPercent: 10,
    monthTopUpGrosze: 0,
    tipsGrosze,
    payoutGrosze: commissionGrosze + tipsGrosze,
    settled: settled === undefined ? null : !!settled,
    settledAt: settled ?? null,
    rows,
  };
}

const saleRow = (
  id: string,
  time: string,
  product: string,
  amountGrosze: number,
  method: Method,
  buyer: Partial<Row>,
): Row => ({
  ...visitRow(id, time, null, product, amountGrosze, method),
  visitId: null,
  source: 'counter',
  ...buyer,
});
export const sales: Row[] = [
  saleRow('oil', '12:15', 'Масло для бороды', 9000, 'cash', {}),
  saleRow('paste', '14:40', 'Матовая паста', 12000, 'card', { customer: 'Ewa Demo 9' }),
  saleRow('shampoo', '17:05', 'Шампунь', 10000, 'blik', { source: 'pickup' }),
];
const saleCost = 14000;

/** Every figure of the salon is the sum of its people and of the sales without a specialist. */
export function salonDay(date: string, staff: Person[], sold = sales): DayReport {
  const saleRevenue = sum(sold.map((row) => row.amountGrosze));
  const saleVat = sum(sold.map((row) => vatOf(row.amountGrosze, 23)));
  const cost = sold.length ? saleCost : 0;
  const rows = [...staff.flatMap((person) => person.rows), ...sold];
  const services = sum(staff.map((person) => person.revenueGrosze));
  const serviceVat = sum(staff.map((person) => person.vatGrosze!));
  const commissionGrosze = sum(staff.map((person) => person.commissionGrosze));
  const payments = paymentsOf(rows);
  const category = {
    vatPercent: 8,
    commissionBase: 'gross' as const,
    commissionPercent: 50,
    monthTopUpGrosze: 0,
    lines: [],
  };
  const net: DayNet = {
    date,
    currency: 'PLN',
    vatConfigured: true,
    vatPayer: true,
    revenueGrosze: services + saleRevenue,
    payments,
    vatGrosze: serviceVat + saleVat,
    commissionGrosze,
    monthTopUpGrosze: 0,
    purchaseCostGrosze: cost,
    productsWithoutCost: 0,
    netGrosze: services + saleRevenue - serviceVat - saleVat - commissionGrosze - cost,
    services: {
      ...category,
      grossGrosze: services,
      vatGrosze: serviceVat,
      withoutVatGrosze: services - serviceVat,
      commissionGrosze,
      purchaseCostGrosze: 0,
      netGrosze: services - serviceVat - commissionGrosze,
    },
    products: {
      ...category,
      vatPercent: 23,
      commissionPercent: 10,
      grossGrosze: saleRevenue,
      vatGrosze: saleVat,
      withoutVatGrosze: saleRevenue - saleVat,
      commissionGrosze: 0,
      purchaseCostGrosze: cost,
      netGrosze: saleRevenue - saleVat - cost,
    },
    tipsGrosze: sum(staff.map((person) => person.tipsGrosze)),
    vouchersSoldGrosze: 0,
    deliveryFeesGrosze: 0,
  };
  return {
    date,
    currency: 'PLN',
    scope: 'location',
    settles: staff.some((person) => person.settled !== null),
    clients: new Set(staff.flatMap((person) => person.rows.map((row) => row.customer ?? row.id)))
      .size,
    services: sum(staff.map((person) => person.services)),
    revenueGrosze: net.revenueGrosze,
    payments,
    servicesGrosze: services,
    productsGrosze: saleRevenue,
    commissionGrosze,
    staff,
    sale: sold.length
      ? {
          revenueGrosze: saleRevenue,
          payments: paymentsOf(sold),
          vatGrosze: saleVat,
          purchaseCostGrosze: cost,
          productsWithoutCost: 0,
          netGrosze: saleRevenue - saleVat - cost,
          quantity: sold.length,
          rows: sold,
        }
      : null,
    net,
  };
}

/** What the server leaves of it for a manager: no VAT, purchase costs and net. */
const hideNet = {
  vatGrosze: null,
  purchaseCostGrosze: null,
  productsWithoutCost: null,
  netGrosze: null,
};
export const forManager = (report: DayReport): DayReport => ({
  ...report,
  net: null,
  staff: report.staff.map((person) => ({ ...person, ...hideNet })),
  sale: report.sale && { ...report.sale, ...hideNet },
});
export const forSpecialist = (report: DayReport, id: string): DayReport => {
  const mine = forManager(report).staff.filter((person) => person.id === id);
  const person = mine[0]!;
  return {
    ...report,
    scope: 'own',
    clients: person.clients,
    services: person.services,
    revenueGrosze: person.revenueGrosze,
    payments: person.payments,
    servicesGrosze: person.revenueGrosze,
    productsGrosze: 0,
    commissionGrosze: person.commissionGrosze,
    staff: mine,
    sale: null,
    net: null,
  };
};

const at = (minutes: number) =>
  String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
const menu: [string, number, Method][] = [
  ['Стрижка', 12000, 'card'],
  ['Борода', 6000, 'blik'],
  ['Виски', 5000, 'cash'],
  ['Укладка', 4000, 'blik'],
];
/** Visits one after another. The last `twice` clients have a second one, a beard after the cut. */
export function visitsOf(id: string, firstClient: number, clients: number, twice = 0): Row[] {
  return Array.from({ length: clients + twice }, (_, index) => {
    const again = index >= clients;
    const [service, price, method] = menu[again ? 1 : index % 3 === 1 ? 2 : 0]!;
    const customer = `Demo ${firstClient + (again ? index - twice : index)}`;
    return visitRow(`${id}-${index}`, at(600 + index * 40), customer, service, price, method);
  });
}
/** The approved picture: 31 clients and 40 services, one specialist not settled yet. */
export const pictureDay = (date: string) => {
  const ilian = [
    visitRow('i1', '10:00', 'Adam Demo 1', 'Стрижка', 12000, 'card'),
    visitRow('i2', '11:00', 'Jan Demo 2', 'Борода', 6000, 'blik'),
    visitRow('i3', '11:40', 'Marek Demo 3', 'Виски', 5000, 'cash', 'Сдача 50 zł завтра'),
    visitRow('i4', '12:20', 'Emil Demo 7', 'Стрижка', 12000, 'card'),
    visitRow('i5', '13:20', 'Emil Demo 7', 'Борода', 6000, 'blik'),
    visitRow('i6', '14:00', 'Ola Demo 6', 'Укладка', 4000, 'blik'),
    visitRow('i7', '14:15', 'Kamil Demo 8', 'Стрижка', 12000, 'card'),
    visitRow('i8', '15:15', 'Kamil Demo 8', 'Борода', 6000, 'blik'),
    visitRow('i9', '15:55', 'Kamil Demo 8', 'Укладка', 4000, 'blik'),
    visitRow('i10', '16:10', 'Nina Demo 5', 'Виски', 5000, 'cash'),
    visitRow('i11', '16:40', 'Leon Demo 4', 'Стрижка', 12000, 'card'),
    visitRow('i12', '17:20', 'Leon Demo 4', 'Борода', 6000, 'cash'),
    visitRow('i13', '18:00', null, 'Стрижка', 12000, 'card'),
  ];
  return salonDay(date, [
    personOf('alexandr', 'Alexandr', visitsOf('alexandr', 100, 10, 2), '20:12'),
    personOf('ilian', 'Ilian', ilian, '00:38', 4000),
    personOf('nazar', 'Nazar', visitsOf('nazar', 200, 12, 3), null),
  ]);
};

export const serveDayReport = (page: Page, report: DayReport) =>
  page.route('**' + auditBase + '/reports/day-report?*', (route) =>
    route.fulfill({
      json: { ...report, date: new URL(route.request().url()).searchParams.get('date') },
    }),
  );
