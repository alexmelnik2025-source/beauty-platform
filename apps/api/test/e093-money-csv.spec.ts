import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
const day = '2026-03-29';
const till = `/reports/till-csv?from=${day}&to=${day}`;
const sales = '/gift-vouchers/export.csv';
const payments = '/gift-vouchers/uses.csv';

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Łucja Коваль');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
});

// Read complete cells, including embedded separators, quotes and line breaks.
function table(csv: string): string[][] {
  expect(csv.startsWith('\uFEFF')).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  const field = /(?:"((?:[^"]|"")*)"|([^;"\r\n]*))(;|\r\n)/y;
  field.lastIndex = 1;
  while (field.lastIndex < csv.length) {
    const match = field.exec(csv);
    if (!match) throw new Error('Malformed CSV');
    row.push(match[1]?.replaceAll('""', '"') ?? match[2]!);
    if (match[3] === '\r\n') {
      rows.push(row);
      row = [];
    }
  }
  expect(row).toEqual([]);
  return rows;
}

async function download(path: string) {
  const res = await ctx
    .http()
    .get(base + path)
    .set(owner.auth)
    .expect('Content-Type', 'text/csv; charset=utf-8')
    .expect(200);
  return table(res.text);
}

it.each([
  [sales, 0],
  [payments, 2],
] as const)('keeps a valid voucher code out of scientific notation in %s', async (path, column) => {
  const code = '234567E2';
  const voucher = await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code,
      amountGrosze: 1000,
      balanceGrosze: 999,
      uses: { create: { amountGrosze: 1 } },
    },
  });
  const copied = (await download(path))[1]![column]!;
  // A numeric import would turn 234567E2 into 23456700.
  expect(Number(copied)).toBeNaN();
  expect(copied).toBe('2345-67E2');
  const lookup = await ctx
    .http()
    .get(`${base}/gift-vouchers/code/${encodeURIComponent(copied)}`)
    .set(owner.auth)
    .expect(200);
  expect(lookup.body.voucher.id).toBe(voucher.id);
});

it('keeps multiline text in one cell and money numeric across the Warsaw clock change', async () => {
  const name = '@Łucja, "Коваль";\r\nUA';
  const recipient = '+Оля, "Ż";\nUA';
  const note = '=1+2; "zł",\r\nКаса';
  const reason = '-1; "Kawa",\nЧай';
  const before = new Date('2026-03-29T00:59:00Z');
  const after = new Date('2026-03-29T01:00:00Z');
  await ctx.prisma.user.update({ where: { id: owner.userId }, data: { name } });
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code: 'ABCD2345',
      createdByUserId: owner.userId,
      recipient,
      note,
      createdAt: new Date('2026-03-28T23:30:00Z'),
      amountGrosze: 123456789,
      balanceGrosze: 0,
      uses: {
        create: [
          { createdAt: before, amountGrosze: 1, note: reason, createdByUserId: owner.userId },
          { createdAt: after, amountGrosze: 123456788, note },
        ],
      },
    },
  });
  const date = new Date(day);
  await ctx.prisma.tillMovement.create({
    data: {
      locationId,
      date,
      kind: 'in',
      amountGrosze: 1,
      note,
      createdByName: name,
      createdAt: before,
    },
  });
  await ctx.prisma.tillClose.create({
    data: {
      locationId,
      date,
      countedCashGrosze: 0,
      expectedCashGrosze: 1,
      note: reason,
      closedByName: name,
      closedAt: after,
    },
  });
  const [journal, vouchers, uses] = await Promise.all([
    download(till),
    download(sales),
    download(payments),
  ]);
  expect(journal.slice(1)).toEqual([
    [day, '01:59', 'Wpłata do kasy', '0,01', '', '', `'${note}`, `'${name}`, ''],
    [day, '03:00', 'Zamknięcie kasy', '0,00', '0,01', '-0,01', `'${reason}`, `'${name}`, '0,00'],
  ]);
  expect(vouchers.slice(1)).toEqual([
    [
      'ABCD2345',
      day,
      `'${name}`,
      `'${recipient}`,
      '1234567,89',
      '1234567,89',
      '0,00',
      '',
      'Wykorzystana',
      `'${note}`,
      '',
    ],
  ]);
  expect(uses.slice(1)).toEqual([
    [day, '01:59', 'ABCD2345', `'${recipient}`, '0,01', `'${reason}`, `'${name}`, '', '', ''],
    [day, '03:00', 'ABCD2345', `'${recipient}`, '1234567,88', `'${note}`, '', '', '', ''],
  ]);
});

it('refuses staff and a different salon without changing the records', async () => {
  const staff = await signUp(ctx, 'staff@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staff.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  const foreign = `/v1/organizations/${other.orgId}/locations/${locationId}`;
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code: 'BARB2345',
      amountGrosze: 1000,
      balanceGrosze: 900,
      uses: { create: { amountGrosze: 100 } },
    },
  });
  await ctx.prisma.tillMovement.create({
    data: {
      locationId,
      date: new Date(day),
      kind: 'in',
      amountGrosze: 1,
      note: 'Kawa',
      createdByName: 'Anna',
    },
  });
  for (const path of [till, sales, payments]) {
    const original = await download(path);
    expect(original).toHaveLength(2);
    await ctx
      .http()
      .get(base + path)
      .set(staff.auth)
      .expect(403);
    await ctx
      .http()
      .get(foreign + path)
      .set(owner.auth)
      .expect(404);
    expect(await download(path)).toEqual(original);
  }
});
