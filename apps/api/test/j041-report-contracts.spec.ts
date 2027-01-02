import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { OpenAPIObject } from '@nestjs/swagger';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const api: OpenAPIObject = JSON.parse(
  readFileSync(resolve(__dirname, '../../../packages/api-client/openapi.json'), 'utf8'),
);
const root = '/v1/organizations/{orgId}/locations/{locationId}/reports/';
const zone = 'Europe/Warsaw';
const contacts = {
  phone: '+48600000041',
  email: 'client41@example.com',
  note: 'Private allergy note',
};
let ctx: TestContext, owner: SignedInUser, outsider: SignedInUser;
let orgId: string, locationId: string, date: string, base: string, foreign: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  date = addDays(localToday(Date.now(), zone), -1);
  owner = await signUp(ctx, 'owner41@example.com');
  outsider = await signUp(ctx, 'other41@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  const other = await createOrgWithLocation(ctx, outsider, 'Other');
  base = root.replace('{orgId}', orgId).replace('{locationId}', locationId);
  foreign = base.replace(orgId, other.orgId);
});

function checkPrivacy(text: string) {
  for (const value of [...Object.values(contacts), owner.email, owner.userId, 'Visit memo'])
    expect(text).not.toContain(value);
}

type Method = 'get' | 'put' | 'post' | 'delete';
function request(method: Method, path: string, input: object, other = false) {
  const url = (other ? foreign : base) + path;
  const http = ctx.http();
  const req = http[method](url).set((other ? outsider : owner).auth);
  if (path === 'till-movements') req.set('Idempotency-Key', 'j041-movement');
  return method === 'get' ? req.query(input) : method === 'delete' ? req : req.send(input);
}

async function refused(
  method: Method,
  path: string,
  input: object,
  status = 404,
  code = 'NOT_FOUND',
  other = false,
) {
  const res = await request(method, path, input, other).expect(status);
  expect(res.body.error.code).toBe(code);
  checkPrivacy(res.text);
}

function foreignDenied(method: Method, path: string, input: object) {
  return refused(method, path, input, 404, 'NOT_FOUND', true);
}

// Resolve each successful response from the saved path, verb and status, including DELETE and 204.
async function report(method: Method, path: string, input: object) {
  const status = method === 'post' ? 201 : path === 'settlement/reminder' ? 204 : 200;
  const route = method === 'delete' ? 'till-movements/{movementId}' : path;
  const response = api.paths[root + route]?.[method]?.responses[status];
  if (!response || '$ref' in response) throw new Error('Missing response for ' + route);
  const res = await request(method, path, input).expect(status);
  checkPrivacy(res.text);
  if (status === 204) {
    expect(response.content).toBeUndefined();
    expect(res.text).toBe('');
    return;
  }
  expect(res.type).toBe('application/json');
  const schema = response.content?.[res.type]?.schema;
  if (!schema || !('$ref' in schema)) throw new Error('Missing schema for ' + route);
  expect(
    registeredResponseSchema(schema.$ref.replace('#/components/schemas/', '')).parse(res.body),
  ).toStrictEqual(res.body);
  return res.body;
}

async function paidVisit() {
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Jan Kowalski', ...contacts },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Anna', userId: owner.userId },
  });
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 12000 },
  });
  const startAt = new Date(zonedToInstant(date, 600, zone));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId: staff.id,
      customerId: customer.id,
      serviceId: service.id,
      source: 'manual',
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      durationMinutes: 30,
      bufferMinutes: 0,
      priceGrosze: 12000,
      paidAt: endAt,
      paymentMethod: 'cash',
      note: 'Visit memo',
    },
  });
}

it('returns the till before and after movements and counts, protecting the original count', async () => {
  const read = () => report('get', 'till-close', { date });
  expect(await read()).toMatchObject({ close: null, movements: [], expectedCashGrosze: 0 });
  const movement = { date, kind: 'in', amountGrosze: 500, note: 'Change' };
  const count = { date, countedCashGrosze: 500, expectedClosedAt: null };
  await foreignDenied('get', 'till-close', { date });
  await foreignDenied('post', 'till-movements', movement);
  await foreignDenied('put', 'till-close', count);
  await refused(
    'post',
    'till-movements',
    { ...movement, amountGrosze: 0 },
    400,
    'VALIDATION_ERROR',
  );
  expect(await read()).toMatchObject({ close: null, movements: [] });
  const added = await report('post', 'till-movements', movement);
  expect(added).toMatchObject({
    expectedCashGrosze: 500,
    movements: [{ note: 'Change', amountGrosze: 500 }],
  });
  const path = 'till-movements/' + added.movements[0].id;
  await foreignDenied('delete', path, {});
  expect(await read()).toEqual(added);
  const closed = await report('put', 'till-close', count);
  expect(closed.close).toMatchObject({ note: null, differenceGrosze: 0 });
  await refused('put', 'till-close', { ...count, countedCashGrosze: 0 }, 409, 'VERSION_CONFLICT');
  expect(await read()).toEqual(closed);
  expect(await report('delete', path, {})).toMatchObject({
    movements: [],
    expectedCashGrosze: 0,
    close: closed.close,
  });
  await refused('delete', path, {});
  const recount = await report('put', 'till-close', {
    date,
    countedCashGrosze: 0,
    note: 'Recount',
    expectedClosedAt: closed.close.closedAt,
  });
  expect(recount.close).toMatchObject({ note: 'Recount', countedCashGrosze: 0 });
  await foreignDenied('get', 'till-history', { date });
  expect(await report('get', 'till-history', { date })).toMatchObject({
    date,
    closes: [
      { before: null, after: closed.close },
      { before: closed.close, after: recount.close },
    ],
    removedMovements: [{ before: added.movements[0], after: null }],
  });
});

it('unlocks yesterday once and settles only the reviewed shift', async () => {
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { settlementMode: 'required', countCash: true },
  });
  const read = () => report('get', 'settlement', { date });
  expect(await read()).toMatchObject({ staff: [] });
  const { staffId, serviceId, endAt } = await paidVisit();
  // A free walk-in needs neither a client record nor a payment method.
  const walkInEnd = new Date(+endAt + 30 * 60_000);
  await ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      source: 'manual',
      status: 'completed',
      startAt: endAt,
      endAt: walkInEnd,
      blockedUntil: walkInEnd,
      durationMinutes: 30,
      bufferMinutes: 0,
      priceGrosze: 0,
    },
  });
  const day = await read();
  expect(day.staff).toMatchObject([
    {
      id: staffId,
      canUnlock: true,
      settled: false,
      visits: [
        { customer: 'Jan Kowalski', paid: true, method: 'cash' },
        { customer: '', paid: false, method: null, dueGrosze: 0 },
      ],
    },
  ]);
  const finish = { date, staffId, snapshot: day.staff[0].snapshot };
  const unlock = { date, staffId, action: 'unlock' };
  await foreignDenied('get', 'settlement', { date });
  await foreignDenied('put', 'settlement', finish);
  await foreignDenied('put', 'settlement/reminder', unlock);
  await refused(
    'put',
    'settlement',
    { ...finish, snapshot: '0'.repeat(64) },
    409,
    'SETTLEMENT_PENDING',
  );
  expect(await read()).toEqual(day);
  await report('put', 'settlement/reminder', unlock);
  await refused('put', 'settlement/reminder', unlock, 409, 'SETTLEMENT_PENDING');
  const settled = await report('put', 'settlement', finish);
  expect(settled.staff).toMatchObject([{ settled: true, cashGrosze: 12000 }]);
  expect(await read()).toEqual(settled);
});

it('exports five documented private CSV attachments for empty and populated periods', async () => {
  const visit = await paidVisit();
  const product = await ctx.prisma.product.create({
    data: { locationId, name: 'Gel', priceGrosze: 300 },
  });
  await ctx.prisma.productSale.create({
    data: {
      locationId,
      appointmentId: visit.id,
      productId: product.id,
      name: product.name,
      unitPriceGrosze: 300,
      quantity: 2,
    },
  });
  await ctx.prisma.stockMovement.create({
    data: {
      productId: product.id,
      kind: 'write_off',
      change: -1,
      quantityAfter: 0,
      createdAt: visit.startAt,
    },
  });
  await report('post', 'till-movements', { date, kind: 'out', amountGrosze: 100, note: 'Bank' });
  const empty = addDays(date, -1);
  for (const [file, header, row] of [
    ['visits', 'Date;Time;Specialist;Service;Client;', date + ';10:00;Anna;Cut;Jan Kowalski;'],
    ['payout', 'Specialist;Completed visits;Paid visits;', 'Anna;1;1;120.00;'],
    ['products', 'Date;Time;Specialist;Product;', date + ';10:00;Anna;Gel;2;3.00;6.00'],
    ['stock-history', 'Date;Time;Product;Change;', date + ';10:00;Gel;Write-off;-1;0;;'],
    ['till', 'Date;Time;Entry;Amount;', ';Cash taken out;1.00;;;Bank;'],
  ] as const) {
    const path = file + '-csv';
    const query = { from: date, to: date, locale: 'en' };
    await foreignDenied('get', path, query);
    await refused('get', path, { ...query, to: empty }, 400, 'VALIDATION_ERROR');
    const response = api.paths[root + path]?.get?.responses[200];
    expect(response).toMatchObject({ content: { 'text/csv': { schema: { type: 'string' } } } });
    for (const from of [empty, date]) {
      const res = await request('get', path, { ...query, from, to: from }).expect(200);
      expect(res.type).toBe('text/csv');
      expect(res.headers['content-disposition']).toMatch(
        new RegExp('^attachment; filename="' + file + '-.+-' + from + '-' + from + '\\.csv"$'),
      );
      expect(res.headers['cache-control']).toBe('private, no-store');
      checkPrivacy(res.text);
      expect(res.text.startsWith('\uFEFF' + header), path).toBe(true);
      if (from === date) expect(res.text).toContain(row);
      else {
        expect(res.text).not.toContain(row);
        expect(res.text).not.toMatch(/Jan Kowalski|Gel|Bank|Write-off/);
        if (file === 'visits' || file === 'stock-history' || file === 'till')
          expect(res.text.trim().split('\r\n')).toHaveLength(1);
        else expect(res.text).toContain('Total;');
      }
      if (file !== 'visits') expect(res.text).not.toContain('Jan Kowalski');
    }
  }
});
