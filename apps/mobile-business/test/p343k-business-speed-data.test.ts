import { expect, it } from 'vitest';
import type { Calendar, CustomerList, ProductList, StaffList } from '../src/api';
import { calendarForTeam } from '../src/calendarColumns';
import { weekLoad } from '../src/calendarLoad';
import { clock } from '../src/calendarTouch';
import { appendClients } from '../src/clients';
import { needsReorder, visitSaleProducts } from '../src/stock';

// CPU time excludes waiting for other CI jobs. Use the median to tolerate one GC pause.
const samples = 3;
function withinBudget<T>(budgetMs: number, calculate: () => T): T {
  const runs = Array.from({ length: samples }, () => {
    const start = process.cpuUsage();
    const result = calculate();
    const { user, system } = process.cpuUsage(start);
    return { result, ms: (user + system) / 1000 };
  });
  const median = runs.sort((a, b) => a.ms - b.ms)[1]!;
  expect(median.ms).toBeLessThan(budgetMs);
  return median.result;
}

it(
  'builds 40 columns once and summarises 600 Monday visits in one week',
  { timeout: 30000 },
  () => {
    const date = '2026-12-28';
    const team = Array.from({ length: 40 }, (_, sortOrder) => ({
      id: String(sortOrder),
      displayName: 'Staff ' + sortOrder,
      active: true,
      sortOrder,
      locationId: 'local',
    })) as StaffList;
    let columnReads = 0;
    let summaryReads = 0;
    let gridReads = 0;
    const staff = team.map(({ id, displayName }) => ({
      get id() {
        columnReads++;
        return id;
      },
      displayName,
      days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }],
    }));
    const appointments = Array.from({ length: 600 }, (_, i) => {
      const start = 540 + Math.floor(i / 40) * 30;
      return {
        get id() {
          gridReads++;
          return String(i);
        },
        date,
        time: clock(start),
        staff: team[i % 40],
        start: date + 'T' + clock(start) + ':00+01:00',
        end: date + 'T' + clock(start + 30) + ':00+01:00',
        service: { name: 'Cut' },
        status: 'confirmed',
        get awaitingApproval() {
          summaryReads++;
          return i % 10 === 0;
        },
      };
    });
    const day = {
      staff,
      appointments,
      location: { timezone: 'Europe/Warsaw' },
      blocks: [],
      timeOff: [],
    } as unknown as Calendar;
    const columns = withinBudget(25, () =>
      calendarForTeam(day, team, { locationId: 'local', role: 'owner' }, null),
    );
    expect(columnReads).toBe(samples * staff.length);
    expect(columns.appointments).toBe(day.appointments);
    expect(columns.staff).toHaveLength(40);
    expect(columns.staff.every((person, i) => person === staff[i])).toBe(true);
    const week = withinBudget(5000, () => weekLoad(columns, date, date));
    expect(summaryReads).toBe(samples * appointments.length);
    // The grid also checks the next two dates for overnight visits across time zones.
    expect(gridReads).toBeLessThanOrEqual(samples * appointments.length * 3);
    expect(week[0]).toMatchObject({ working: 40, visits: 600, waiting: 60, percent: 94 });
    expect(week[0]!.free).toEqual(Array(40).fill({ start: 990, end: 1020 }));
    expect(week.slice(1).every((day) => day.percent === null)).toBe(true);
  },
);

it('indexes 5000 clients once and preserves unchanged rows on an overlapping refresh', () => {
  let reads = 0;
  const current: CustomerList = Array.from({ length: 5000 }, (_, i) => ({
    get id() {
      reads++;
      return String(i);
    },
    name: 'Client ' + i,
    locale: 'en',
    phone: null,
    email: null,
    note: null,
    tags: null,
    birthday: null,
    anonymizedAt: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00Z',
  }));
  const page = current.slice(-100).map((client, i) => ({ ...client, version: i % 2 ? 2 : 1 }));
  reads = 0;
  const merged = withinBudget(25, () => appendClients(current, page));
  expect(reads).toBe(samples * current.length);
  expect(merged).toHaveLength(5000);
  expect(merged.every((row, i) => row === (i >= 4900 && i % 2 ? page[i - 4900] : current[i]))).toBe(
    true,
  );
});

it('indexes reservations once for 3000 products and finds low stock', () => {
  let reads = 0;
  const products: ProductList['products'] = Array.from({ length: 3000 }, (_, i) => ({
    id: String(i),
    name: 'Product ' + i,
    active: true,
    priceGrosze: 1000,
    stockQuantity: i % 5 ? 10 : 3,
    lowStock: i % 5 === 0,
    lowStockAt: 3,
    effectiveLowStockAt: 3,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    catalogProductId: null,
    inSalonShop: false,
    inMarketplace: false,
  }));
  const reserved = products
    .map(({ id }, i) => ({
      get productId() {
        reads++;
        return id;
      },
      quantity: 1 + (i % 3),
    }))
    .reverse();
  const list = { products, reserved, sold30Days: [] };
  const stock = withinBudget(50, () => {
    const rows = visitSaleProducts(list);
    const reorder = rows.filter(needsReorder);
    return { rows, reorder };
  });
  expect(reads).toBe(samples * reserved.length);
  expect(stock.rows).toHaveLength(3000);
  expect(stock.rows.every((row, i) => row.reserved === 1 + (i % 3))).toBe(true);
  expect(stock.reorder).toHaveLength(600);
});
