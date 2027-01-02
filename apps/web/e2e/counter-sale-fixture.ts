import type { Page } from '@playwright/test';
import type { CounterProduct, CounterSaleBody, CounterVisit } from '../../mobile-business/src/api';
import { auditBase, installAuditSession } from './audit-business';

const date = '2026-11-20';
const visitPath = `${auditBase}/appointments/visit`;
const counterPath = `${auditBase}/counter-sales`;
const PHOTO = (color: string, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="${color}"/><text x="48" y="58" font-size="26" fill="#fff" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`;

export const NAMES = {
  pl: { shampoo: 'Szampon', paste: 'Pasta matowa', oil: 'Olejek do brody', cut: 'Strzyżenie' },
  ru: { shampoo: 'Шампунь', paste: 'Матовая паста', oil: 'Масло для бороды', cut: 'Стрижка' },
};

/** A salon with three products and one visit today; the sales change the stock as on the server. */
export async function counterSalon(
  page: Page,
  role: 'owner' | 'staff',
  {
    locale = 'pl' as 'pl' | 'ru',
    permissions = {} as Parameters<typeof installAuditSession>[2],
    visitPaid = false,
    visitStatus = 'completed' as 'confirmed' | 'completed',
    visitStaff = 'staff' as 'staff' | 'ola',
  } = {},
) {
  const names = NAMES[locale];
  await page.clock.setFixedTime(new Date(`${date}T14:00:00Z`));
  await installAuditSession(page, role, permissions);
  const products: (CounterProduct & { available: number })[] = [
    { id: 'shampoo', name: names.shampoo, priceGrosze: 9000, available: 6, barcode: '590001' },
    { id: 'paste', name: names.paste, priceGrosze: 12000, available: 4, barcode: '590002' },
    { id: 'oil', name: names.oil, priceGrosze: 14000, available: 1, barcode: '590003' },
  ].map((p) => ({ ...p, catalogProductId: p.id }));
  const staff = [
    { id: 'staff', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 },
    { id: 'ola', displayName: 'Ola', active: true, serviceIds: ['cut'], sortOrder: 1 },
    { id: 'left', displayName: 'Jan', active: false, serviceIds: [], sortOrder: 2 },
  ].map((s) => ({ ...s, userId: role === 'staff' && s.id === 'staff' ? 'user' : null }));
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '14:00',
    start: `${date}T13:00:00Z`,
    end: `${date}T13:30:00Z`,
    status: visitStatus,
    service: { id: 'cut', name: names.cut },
    staff: { id: visitStaff, displayName: visitStaff === 'ola' ? 'Ola' : 'Anna' },
    customer: { id: 'adam', name: 'Adam' },
    durationMinutes: 30,
    paidAt: visitPaid ? `${date}T13:35:00Z` : null,
    paymentMethod: visitPaid ? 'cash' : null,
    priceGrosze: 8000,
    tipGrosze: 0,
    discountGrosze: 0,
  };
  const today: CounterVisit[] = [
    {
      appointmentId: 'visit',
      customerId: 'adam',
      name: 'Adam',
      start: visit.start,
      serviceName: names.cut,
      staffName: 'Anna',
      onBill: !visitPaid,
    },
  ];
  const location = { id: 'loc', name: 'Studio', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const purchase = { quantity: 1, currency: 'PLN', appointmentId: null };
  const reads: Record<string, unknown> = {
    [`${auditBase}/calendar`]: { from: date, location, staff: [], appointments: [visit] },
    [`${auditBase}/waitlist`]: { items: [] },
    [`${auditBase}/staff`]: staff,
    [`${auditBase}/products`]: {
      products: products.map((p) => ({
        ...p,
        active: true,
        stockQuantity: p.available,
        supplier: null,
      })),
      sold30Days: [],
      reserved: [],
    },
    [visitPath]: visit,
    [`${visitPath}/photos`]: { items: [] },
    [`${visitPath}/reservations`]: { reservations: [], toHandGrosze: 0 },
    [`${visitPath}/coupons`]: { tier: null, applied: [], available: [] },
    [`${visitPath}/gift-voucher-payments`]: { payments: [], totalGrosze: 0 },
    [`${counterPath}/products`]: { products },
    [`${counterPath}/clients`]: { visits: today },
    '/v1/organizations/org/customers/adam': {
      id: 'adam',
      name: 'Adam',
      products: {
        purchases: [
          { ...purchase, name: names.paste, totalGrosze: 12000, start: '2026-11-12T10:00:00Z' },
          { ...purchase, name: names.shampoo, totalGrosze: 9000, start: '2026-10-03T10:00:00Z' },
        ],
        totals: [],
      },
    },
    '/v1/organizations/org/customers': [
      { id: 'adam', name: 'Adam', phone: null, email: null },
      { id: 'ewa', name: 'Ewa Nowak', phone: null, email: null },
    ],
  };
  const sales: { key: string | undefined; body: CounterSaleBody }[] = [];
  /** What went on the bill of the visit, in the order it was sold. */
  const atVisit: { productId: string; quantity: number }[] = [];
  const bill: { id: string; productId: string; quantity: number }[] = [];
  const billed = () => {
    const rows = bill.map((row) => {
      const product = products.find((p) => p.id === row.productId)!;
      return {
        ...row,
        name: product.name,
        unitPriceGrosze: product.priceGrosze,
        totalGrosze: product.priceGrosze * row.quantity,
        saleStaffId: visit.staff.id,
        saleStaffName: visit.staff.displayName,
        earnsProductCommission: true,
      };
    });
    return {
      sales: rows,
      totalGrosze: rows.reduce((sum, row) => sum + row.totalGrosze, 0),
      usedProductIds: [],
    };
  };
  const undone: string[] = [];
  // What the server answers instead of selling, one answer per try.
  const refusals: ('offline' | { code: string; change?: () => void })[] = [];
  let lines: { saleId: string; productId: string; quantity: number }[] = [];
  const giveBack = (ids: string[]) => {
    for (const line of lines.filter((l) => ids.includes(l.saleId)))
      products.find((p) => p.id === line.productId)!.available += line.quantity;
    lines = lines.filter((l) => !ids.includes(l.saleId));
  };
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') {
      const card = path.startsWith('/v1/') && products.find((p) => path.endsWith(`/${p.id}`));
      if (path === `${visitPath}/products`) return route.fulfill({ json: billed() });
      if (path in reads) return route.fulfill({ json: reads[path] });
      if (path.startsWith('/v1/public/photos/')) {
        const colors = { shampoo: '#546b5b', paste: '#54616b', oil: '#725f49' };
        const id = path.split('/').at(-1) as keyof typeof colors;
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: PHOTO(colors[id], names[id].slice(0, 2).toUpperCase()),
        });
      }
      if (card) return route.fulfill({ json: { id: card.id, name: card.name, photoId: card.id } });
      return route.fallback();
    }
    if (request.method() === 'POST' && path === counterPath) {
      const body = request.postDataJSON() as CounterSaleBody;
      sales.push({ key: request.headers()['idempotency-key'], body });
      const refusal = refusals.shift();
      if (refusal === 'offline') return route.abort('connectionreset');
      if (refusal) {
        refusal.change?.();
        return route.fulfill({
          status: 409,
          json: { error: { code: refusal.code, message: 'Conflict' } },
        });
      }
      const sold = body.items.map((item, index) => {
        const product = products.find((p) => p.id === item.productId)!;
        product.available -= item.quantity;
        return {
          saleId: `line-${index}`,
          productId: product.id,
          name: product.name,
          quantity: item.quantity,
          totalGrosze: item.quantity * product.priceGrosze,
          remaining: product.available,
        };
      });
      lines = sold;
      const seller = body.appointmentId ? 'staff' : body.saleStaffId;
      return route.fulfill({
        status: 201,
        json: {
          id: body.paymentMethod ? 'sale' : null,
          appointmentId: body.appointmentId ?? null,
          totalGrosze: sold.reduce((sum, line) => sum + line.totalGrosze, 0),
          paymentMethod: body.paymentMethod,
          voucherGrosze: body.voucherGrosze,
          restMethod: body.restMethod,
          sellerName: staff.find((s) => s.id === seller)?.displayName ?? null,
          lines: sold,
        },
      });
    }
    if (request.method() === 'POST' && path === `${visitPath}/status`) {
      Object.assign(visit, { status: 'completed', version: visit.version + 1 });
      return route.fulfill({ json: visit });
    }
    if (request.method() === 'POST' && path === `${visitPath}/products`) {
      if (visit.status !== 'completed')
        return route.fulfill({ status: 409, json: { error: { code: 'NOT_COMPLETED' } } });
      const body = request.postDataJSON() as (typeof atVisit)[number];
      products.find((p) => p.id === body.productId)!.available -= body.quantity;
      bill.push({ id: `visit-${atVisit.length}`, ...body });
      atVisit.push(body);
      return route.fulfill({ status: 201, json: billed() });
    }
    if (request.method() === 'POST' && path === `${counterPath}/sale/cancel`) {
      undone.push('sale');
      giveBack(lines.map((l) => l.saleId));
      return route.fulfill({ json: { id: 'sale', cancelledAt: `${date}T14:01:00Z` } });
    }
    if (request.method() === 'DELETE' && path.startsWith(`${visitPath}/products/`)) {
      const id = path.split('/').at(-1)!;
      undone.push(id);
      giveBack([id]);
      const row = bill.findIndex((sale) => sale.id === id);
      if (row >= 0) {
        const [sale] = bill.splice(row, 1);
        products.find((p) => p.id === sale!.productId)!.available += sale!.quantity;
      }
      return route.fulfill({ json: billed() });
    }
    return route.fallback();
  });
  return { products, sales, atVisit, undone, refusals, visit };
}
