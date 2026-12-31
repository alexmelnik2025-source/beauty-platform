import type { Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { z } from 'zod';
import { createClientSession } from '../src/client/client-session';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  voucherOrderListSchema,
  voucherOrderSchema,
  voucherSettingsSchema,
} from '../src/vouchers/voucher-orders.schemas';
import {
  giftVoucherDetailsSchema,
  giftVoucherListSchema,
  giftVoucherSchema,
  publicGiftVoucherSchema,
  visitVoucherBalanceSchema,
  visitVoucherPaymentsSchema,
} from '../src/vouchers/vouchers.schemas';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let auth: { Authorization: string };
let base: string;
let cards: string;
let slug: string;
let otherBase: string;
let otherAuth: typeof auth;
const tz = 'Europe/Warsaw';

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com', 'Owner Name');
  auth = owner.auth;
  const salon = await createOrgWithLocation(ctx, owner, 'Salon');
  slug = salon.slug;
  await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: { onlineBookingEnabled: true },
  });
  const otherOwner = await signUp(ctx, 'other@example.com');
  otherAuth = otherOwner.auth;
  const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
  otherBase = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
  base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
  cards = base + '/gift-vouchers';
});

// The strict response schemas used by @ApiZodResponse reject missing and extra fields, including nested ones.
async function json<T>(request: Test, schema: z.ZodType<T>, status = 200) {
  const res = await request.expect(status).expect('Content-Type', /application\/json/);
  return schema.parse(res.body);
}
async function error(request: Test, status = 404, code = 'NOT_FOUND') {
  expectError((await request.expect(status)).body, code);
}
const get = (url: string) => ctx.http().get(url).set(auth);
const post = (url: string, data: object = {}) => ctx.http().post(url).set(auth).send(data);
const sell = (data: object = {}) =>
  json(post(cards, { amountGrosze: 10000, ...data }), giftVoucherSchema, 201);
const list = () => json(get(cards), giftVoucherListSchema);

it('checks sale, list, both lookups, public fields, edits and cancellation', async () => {
  expect((await list()).vouchers).toEqual([]);
  await error(post(cards, { amountGrosze: 0 }), 400, 'VALIDATION_ERROR');
  await error(get(otherBase + '/gift-vouchers'));
  const empty = { recipient: null, note: null, validUntil: null, paymentMethod: null };
  const full = {
    recipient: 'Private recipient',
    note: 'Private note',
    validUntil: addDays(localToday(Date.now(), tz), 60),
    paymentMethod: 'card',
  };
  for (const fields of [empty, full]) {
    const card = await sell(fields === empty ? {} : full);
    expect(card).toMatchObject(fields);
    const url = cards + '/' + card.id;
    const change = (data: object) => ctx.http().patch(url).set(auth).send(data);
    const publicUrl = `/v1/public/locations/${slug}/gift-vouchers/${card.code}`;
    const details = () => json(get(url), giftVoucherDetailsSchema);
    expect((await list()).vouchers).toContainEqual(card);
    expect(await details()).toEqual({ voucher: card, uses: [] });
    expect(await json(get(cards + '/code/' + card.code), giftVoucherDetailsSchema)).toEqual(
      await details(),
    );
    expect(await json(ctx.http().get(publicUrl), publicGiftVoucherSchema)).toEqual({
      code: card.code,
      amountGrosze: 10000,
      balanceGrosze: 10000,
      currency: 'PLN',
      validUntil: fields.validUntil,
      status: 'active',
    });
    await error(post(otherBase + '/gift-vouchers/' + card.id + '/cancel').set(otherAuth));
    expect((await details()).voucher).toEqual(card);
    const edit = fields === empty ? full : empty;
    expect(await json(change(edit), giftVoucherSchema)).toEqual({ ...card, ...edit });
    expect(await json(post(url + '/cancel'), giftVoucherSchema)).toMatchObject({
      ...edit,
      status: 'cancelled',
      cancelledAt: expect.any(String),
    });
    await error(change(full), 409, 'VOUCHER_CANCELLED');
  }
  await error(get(cards + '/code/UNKNOWNCODE'));
  await error(ctx.http().get(`/v1/public/locations/${slug}/gift-vouchers/UNKNOWNCODE`));
  await error(get(cards + '/bad-id'));
});

async function book() {
  const serviceId = (
    await post(base + '/services', { name: 'Cut', durationMinutes: 30, priceGrosze: 8000 }).expect(
      201,
    )
  ).body.id as string;
  const staffId = (
    await post(base + '/staff', { displayName: 'Ola', serviceIds: [serviceId] }).expect(201)
  ).body.id as string;
  const day = addDays(localToday(Date.now(), tz), 2);
  return (
    await post(base + '/appointments', {
      serviceId,
      staffId,
      start: new Date(zonedToInstant(day, 600, tz)).toISOString(),
      allowOutsideHours: true,
      customer: { name: 'Private customer', phone: '+48600000002' },
    }).expect(201)
  ).body.id as string;
}

it('checks counter and visit payments, balance and reversals without exposing visit or card notes', async () => {
  const appointmentId = await book();
  const visit = base + '/appointments/' + appointmentId;
  const payments = () => json(get(visit + '/gift-voucher-payments'), visitVoucherPaymentsSchema);
  expect(await payments()).toEqual({ payments: [], totalGrosze: 0 });
  await error(
    get(otherBase + '/appointments/' + appointmentId + '/gift-voucher-payments').set(otherAuth),
  );
  await error(get(visit + '/gift-voucher-balance/UNKNOWNCODE'));
  for (const linked of [false, true]) {
    const validUntil = linked ? addDays(localToday(Date.now(), tz), 10) : null;
    const card = await sell({ validUntil, recipient: 'Private recipient', note: 'Private note' });
    const url = cards + '/' + card.id;
    const balance = () =>
      json(get(visit + '/gift-voucher-balance/' + card.code), visitVoucherBalanceSchema);
    const paid = await json(
      post(url + '/redeem', {
        amountGrosze: 2000,
        ...(linked ? { appointmentId, note: 'Payment note' } : {}),
      }),
      giftVoucherDetailsSchema,
    );
    expect(paid.uses).toMatchObject([
      {
        appointmentId: linked ? appointmentId : null,
        note: linked ? 'Payment note' : null,
        undoneDate: null,
      },
    ]);
    expect(await balance()).toEqual({ balanceGrosze: 8000, validUntil, status: 'active' });
    expect(await json(get(url), giftVoucherDetailsSchema)).toEqual(paid);
    expect(await json(get(cards + '/code/' + card.code), giftVoucherDetailsSchema)).toEqual(paid);
    await error(post(url + '/redeem', { amountGrosze: 8001 }), 409, 'VOUCHER_BALANCE');
    const use = paid.uses[0]!;
    if (linked)
      expect(await payments()).toMatchObject({
        payments: [{ id: use.id, undoneDate: null }],
        totalGrosze: 2000,
      });
    else expect((await payments()).payments).toEqual([]);
    await error(post(url + '/uses/' + card.id + '/undo'));
    const undone = await json(post(url + '/uses/' + use.id + '/undo'), giftVoucherDetailsSchema);
    expect(undone).toMatchObject({
      voucher: { balanceGrosze: 10000 },
      uses: [{ id: use.id, undoneDate: expect.any(String), undoneByName: 'Owner Name' }],
    });
    expect((await balance()).balanceGrosze).toBe(10000);
    if (linked)
      expect(await payments()).toMatchObject({
        totalGrosze: 0,
        payments: [{ id: use.id, undoneDate: expect.any(String) }],
      });
  }
});

it.each([
  ['export.csv', 11],
  ['uses.csv', 10],
] as const)('checks %s with no rows, blank cells and filled cells', async (file, width) => {
  const url = cards + '/' + file;
  async function rows() {
    const res = await get(url)
      .expect(200)
      .expect('Content-Type', /text\/csv/)
      .expect('Cache-Control', 'private, no-store');
    const lines = (res.text as string)
      .trimEnd()
      .split('\r\n')
      .map((line) => line.split(';'));
    for (const line of lines) expect(line).toHaveLength(width);
    expect(res.text).not.toContain('owner@example.com');
    return lines.slice(1);
  }
  expect(await rows()).toEqual([]);
  await error(get(url).query({ locale: 'invalid' }), 400, 'VALIDATION_ERROR');
  await error(get(otherBase + '/gift-vouchers/' + file));
  for (const recipient of [null, 'Gift recipient']) {
    const card = await sell({ recipient });
    await json(
      post(cards + '/' + card.id + '/redeem', { amountGrosze: 500 }),
      giftVoucherDetailsSchema,
    );
    const data = await rows();
    expect(data).toHaveLength(recipient ? 2 : 1);
    const row = data.find((line) =>
      line.some((cell) => cell.replaceAll('-', '').includes(card.code)),
    );
    expect(row?.[3]?.replaceAll('"', '')).toBe(recipient ?? '');
  }
});

it('checks defaults, saved settings and both types of orders without buyer email or private greetings', async () => {
  const settings = base + '/gift-voucher-settings';
  const orders = base + '/gift-voucher-orders';
  const waiting = () => json(get(orders), voucherOrderListSchema);
  const save = (data: object) => ctx.http().put(settings).set(auth).send(data);
  const defaults = await json(get(settings), voucherSettingsSchema);
  expect(defaults.enabled).toBe(false);
  await error(get(otherBase + '/gift-voucher-settings'));
  await error(save({ ...defaults, presetsGrosze: [] }), 400, 'VALIDATION_ERROR');
  const enabled = { ...defaults, enabled: true, presetsGrosze: [10000] };
  expect(await json(save(enabled), voucherSettingsSchema)).toEqual(enabled);
  expect(await json(get(settings), voucherSettingsSchema)).toEqual(enabled);
  expect(await waiting()).toEqual({ currency: 'PLN', orders: [] });
  await error(get(otherBase + '/gift-voucher-orders'));
  const email = 'buyer@example.com';
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  for (const gift of [
    null,
    { to: 'Private recipient', message: 'Private greeting', from: 'Private sender' },
  ]) {
    const placed = await ctx
      .http()
      .post('/v1/client/gift-voucher-orders')
      .set('Authorization', 'Bearer ' + token)
      .send({ slug, buyerName: 'Buyer Name', amountGrosze: 10000, gift })
      .expect(201);
    const id = placed.body.id as string;
    const path = '/gift-voucher-orders/' + id + '/pay';
    const pay = (at: string) => post(at + path, { paymentMethod: 'card' });
    const pending = await waiting();
    expect(pending.orders).toMatchObject([
      { id, clientName: 'Buyer Name', amountGrosze: 10000, gift: !!gift, status: 'waiting' },
    ]);
    expect(JSON.stringify(pending)).not.toContain('Private');
    expect(JSON.stringify(pending)).not.toContain(email);
    await error(pay(otherBase).set(otherAuth));
    expect(await waiting()).toEqual(pending);
    expect(await json(pay(base), voucherOrderSchema)).toEqual({
      ...pending.orders[0],
      status: 'paid',
    });
    await error(pay(base), 409, 'VOUCHER_ORDER_PAID');
    expect(await waiting()).toEqual({ currency: 'PLN', orders: [] });
  }
  expect((await list()).vouchers).toHaveLength(2);
  expect(await json(save(defaults), voucherSettingsSchema)).toEqual(defaults);
});
