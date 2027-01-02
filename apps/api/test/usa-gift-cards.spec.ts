import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCALES } from '../src/auth/auth.schemas';
import { createClientSession } from '../src/client/client-session';
import { voucherPaidPushText } from '../src/client-push/client-push.texts';
import { registeredResponseSchema } from '../src/common/openapi';
import { PUSH_BODY_MAX } from '../src/push/push-fit';
import { CSV_LOCALES } from '../src/reports/visits-csv';
import { addDays, localToday } from '../src/scheduling/time';
import { US_GIFT_CARD_WORDS } from '../src/vouchers/us-gift-card-words';
import { cashOutBelowGrosze } from '../src/vouchers/us-gift-cards';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Owner 01.01.2027: in the USA a gift card never expires and a small rest is given in cash. */

const ANNA = 'anna@example.com';
const PL = { country: 'PL', state: null, currency: 'PLN', timezone: 'Europe/Warsaw' };
const US = { country: 'US', currency: 'USD', timezone: 'America/New_York' };

let ctx: TestContext;
let owner: SignedInUser;
let manager: SignedInUser;
let seller: SignedInUser;
let orgId: string;
let locationId: string;
let salon: string;
let slug: string;
let zone: string;

const moveTo = async (
  place: { timezone: string; country: string; currency: string },
  state = 'NY',
) => {
  zone = place.timezone;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { state, onlineBookingEnabled: true, ...place },
  });
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Olga Owner');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  salon = `/v1/organizations/${orgId}/locations/${locationId}`;
  const join = async (email: string, role: 'manager' | 'staff') => {
    const user = await signUp(ctx, email, role);
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        permissionOverrides: role === 'staff' ? { sellVouchers: true } : {},
        locations: { create: [{ locationId }] },
      },
    });
    return user;
  };
  manager = await join('manager@example.com', 'manager');
  seller = await join('seller@example.com', 'staff');
  await moveTo(US);
});

type Card = {
  id: string;
  code: string;
  status: string;
  balanceGrosze: number;
  validUntil: string | null;
  neverExpires?: true;
  cashOutGrosze?: number;
};
type Details = { voucher: Card; uses: { id: string; cashOut?: true; byName: string | null }[] };

const valid = <T>(name: string, body: T): T => {
  expect(registeredResponseSchema(name).safeParse(body).error).toBeUndefined();
  return body;
};
const post = (path: string, body: object = {}, who = owner, key?: string) =>
  ctx
    .http()
    .post(`${salon}/gift-vouchers${path}`)
    .set(who.auth)
    .set(key ? { 'idempotency-key': key } : {})
    .send(body);
const read = async (path: string) =>
  (await ctx.http().get(`${salon}${path}`).set(owner.auth).expect(200)).body;
const sell = async (body: object = {}, who = owner): Promise<Card> =>
  valid(
    'GiftVoucher',
    (await post('', { amountGrosze: 8000, paymentMethod: 'cash', ...body }, who).expect(201)).body,
  );
/** A card of $80 with this much left on it. */
async function rest(left: number): Promise<Card> {
  const { id } = await sell();
  const paid = await post(`/${id}/redeem`, { amountGrosze: 8000 - left }).expect(200);
  return (valid('GiftVoucherDetails', paid.body) as Details).voucher;
}
const cashOut = (id: string, amountGrosze: number, who = owner, key?: string) =>
  post(`/${id}/cash-out`, { amountGrosze }, who, key);
const today = () => localToday(Date.now(), zone);
const till = async () =>
  valid('TillClose', await read(`/reports/till-close?date=${today()}`)) as {
    expectedCashGrosze: number;
    vouchersCashGrosze: number;
    cashOutGrosze: number;
    cashInGrosze: number;
    movements: { id: string; kind: string; amountGrosze: number; voucherCode?: string }[];
  };

describe('a gift card of a salon in the USA has no end', () => {
  it('ignores a date at the sale and in a change', async () => {
    for (const validUntil of [addDays(today(), 30), '2020-01-01']) {
      const card = await sell({ validUntil });
      expect(card).toMatchObject({ validUntil: null, neverExpires: true, status: 'active' });
      const { body } = await ctx
        .http()
        .patch(`${salon}/gift-vouchers/${card.id}`)
        .set(owner.auth)
        .send({ validUntil, recipient: 'Ann' })
        .expect(200);
      expect(body).toMatchObject({ validUntil: null, recipient: 'Ann' });
    }
    expect(await ctx.prisma.giftVoucher.count({ where: { validUntil: { not: null } } })).toBe(0);
    expect((await read('/gift-vouchers')).expiringSoon.count).toBe(0);
  });

  it('says so to the client: the offer, the wallet, the code check and the push', async () => {
    await ctx.prisma.giftVoucherSettings.create({ data: { locationId, enabled: true } });
    const page = (await ctx.http().get(`/v1/public/locations/${slug}`).expect(200)).body;
    expect(page.voucherOffer.validMonths).toBeNull();
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Anna', phone: '+12125550123', email: ANNA },
    });
    const session = await ctx.prisma.$transaction((tx) =>
      createClientSession(tx, { email: ANNA, clientType: 'mobile', userAgent: null }),
    );
    const anna = { authorization: `Bearer ${session.token}` };
    const order = await ctx
      .http()
      .post('/v1/client/gift-voucher-orders')
      .set(anna)
      .send({ slug, amountGrosze: 20_000 })
      .expect(201);
    await ctx
      .http()
      .post(`${salon}/gift-voucher-orders/${order.body.id}/pay`)
      .set(owner.auth)
      .send({ paymentMethod: 'card' })
      .expect(200);
    const mine = async () =>
      valid(
        'ClientVoucherList',
        (await ctx.http().get('/v1/client/gift-vouchers').set(anna).expect(200)).body,
      ).items[0];
    const card = await mine();
    expect(card).toMatchObject({ validUntil: null, neverExpires: true, status: 'active' });
    const check = await ctx.http().get(`/v1/public/locations/${slug}/gift-vouchers/${card.code}`);
    expect(valid('PublicGiftVoucher', check.body)).toMatchObject({
      validUntil: null,
      neverExpires: true,
    });

    await post(`/${card.id}/redeem`, { amountGrosze: 19_700 }).expect(200);
    await cashOut(card.id, 300).expect(200);
    const after = await mine();
    expect(after).toMatchObject({ status: 'used', balanceGrosze: 0 });
    expect(after.uses).toMatchObject([
      { amountGrosze: 300, cashOut: true },
      { amountGrosze: 19_700 },
    ]);
    expect(after.uses[1]).not.toHaveProperty('cashOut');
  });

  it('has the words in every language, short enough for a push', () => {
    for (const locale of LOCALES) {
      const text = (neverExpires: boolean) =>
        voucherPaidPushText(locale, {
          salonName: 'Barber',
          amountGrosze: 20_000,
          currency: 'USD',
          gift: true,
          neverExpires,
        }).body;
      expect(text(true)).toBe(`${text(false)} ${US_GIFT_CARD_WORDS[locale].noExpiration}.`);
      expect(text(true).length).toBeLessThanOrEqual(PUSH_BODY_MAX);
    }
    expect(US_GIFT_CARD_WORDS.en.noExpiration).toBe('No expiration');
  });
});

describe('the small rest in cash', () => {
  it('has a limit for each state', () => {
    const limit = (state: string | null, place = US) => cashOutBelowGrosze({ ...place, state });
    expect([limit('CA'), limit('NY'), limit('TX'), limit(null)]).toEqual([1500, 500, 500, 500]);
    expect(limit(null, PL)).toBe(0);
    expect(limit('CA', { ...US, currency: 'PLN' })).toBe(0);
  });

  it.each([
    ['CA', 1499, 1500],
    ['NY', 499, 500],
    ['TX', 499, 500],
  ])('in %s gives %i cents and refuses %i', async (state, small, large) => {
    await moveTo(US, state);
    const big = await rest(large);
    expect(big).not.toHaveProperty('cashOutGrosze');
    expectError((await cashOut(big.id, large).expect(409)).body, 'VOUCHER_CASH_OUT_LIMIT');
    const card = await rest(small);
    expect(card.cashOutGrosze).toBe(small);
    await cashOut(card.id, small).expect(200);
  });

  it('closes the card, takes the cash out of the till and is not a payment', async () => {
    const card = await rest(402);
    const report = async () =>
      (await read(`/reports?from=${today()}&to=${today()}`)) as { giftVouchers: object };
    const before = { till: await till(), report: await report() };
    const day = await read(`/reports/day-summary?date=${today()}`);
    expect(before.till.expectedCashGrosze).toBe(8000);

    const { voucher, uses } = valid(
      'GiftVoucherDetails',
      (await cashOut(card.id, 402, manager).expect(200)).body,
    ) as Details;
    expect(voucher).toMatchObject({ status: 'used', balanceGrosze: 0 });
    expect(voucher).not.toHaveProperty('cashOutGrosze');
    expect(uses[0]).toMatchObject({ amountGrosze: 402, cashOut: true, byName: 'manager' });

    const after = await till();
    expect(after).toMatchObject({
      expectedCashGrosze: 7598,
      vouchersCashGrosze: 8000,
      cashOutGrosze: 402,
      movements: [
        { kind: 'out', amountGrosze: 402, voucherCode: card.code, createdByName: 'manager' },
      ],
    });
    // Nothing of it in the revenue, in the payments with vouchers or in anybody's percent.
    expect(await read(`/reports/day-summary?date=${today()}`)).toEqual(day);
    const strip = ({ giftVouchers, ...others }: { giftVouchers: object }) => ({
      ...others,
      tillCloses: null,
      giftVouchers: { ...giftVouchers, activeBalanceGrosze: null },
    });
    expect(strip(await report())).toEqual(strip(before.report));

    const closed = await ctx
      .http()
      .put(`${salon}/reports/till-close`)
      .set(owner.auth)
      .send({ date: today(), countedCashGrosze: 7598 })
      .expect(200);
    expect(closed.body.close.differenceGrosze).toBe(0);
  });

  it('is undone at the card, never in the till: the cash comes back today', async () => {
    const card = await rest(402);
    const { uses } = (await cashOut(card.id, 402).expect(200)).body as Details;
    const [movement] = (await till()).movements;
    await ctx
      .http()
      .delete(`${salon}/reports/till-movements/${movement!.id}`)
      .set(owner.auth)
      .expect(404);
    // A cancelled card takes its sale out of the till as well: the rest would leave twice.
    expectError((await post(`/${card.id}/cancel`).expect(409)).body, 'VOUCHER_CASHED_OUT');
    const undo = () => post(`/${card.id}/uses/${uses[0]!.id}/undo`);
    const twice = await Promise.all([undo(), undo()]);
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    const after = await till();
    expect(after).toMatchObject({
      expectedCashGrosze: 8000,
      cashInGrosze: 402,
      cashOutGrosze: 402,
    });
    expect(after.movements).toHaveLength(2);
    const back = (await read(`/gift-vouchers/${card.id}`)) as Details;
    expect(back.voucher).toMatchObject({
      status: 'active',
      balanceGrosze: 402,
      cashOutGrosze: 402,
    });
    await cashOut(card.id, 402).expect(200);
    expect((await till()).expectedCashGrosze).toBe(7598);
  });

  it('happens once: a lost answer, two people, and a payment at the same moment', async () => {
    const first = await rest(402);
    const saved = await cashOut(first.id, 402, owner, 'cash-out-1').expect(200);
    const again = await cashOut(first.id, 402, owner, 'cash-out-1').expect(200);
    expect(again.body).toEqual(saved.body);
    expectError((await cashOut(first.id, 402).expect(409)).body, 'VOUCHER_BALANCE_CHANGED');
    expect((await till()).movements).toHaveLength(1);

    for (let round = 0; round < 6; round++) {
      const { id } = await rest(402);
      const answers = await Promise.all([
        cashOut(id, 402),
        post(`/${id}/redeem`, { amountGrosze: 402 }, seller),
        cashOut(id, 402, manager),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      const uses = await ctx.prisma.giftVoucherUse.findMany({ where: { voucherId: id } });
      expect(uses.reduce((sum, use) => sum + use.amountGrosze, 0)).toBe(8000);
      const given = uses.filter((use) => use.cashOut).map((use) => use.id);
      const moved = await ctx.prisma.tillMovement.count({ where: { voucherUseId: { in: given } } });
      expect(moved).toBe(given.length);
      expect(
        (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).balanceGrosze,
      ).toBe(0);
    }
  });

  it('refuses another amount than the whole rest, a cancelled card and wrong people', async () => {
    const card = await rest(402);
    expectError((await cashOut(card.id, 401).expect(409)).body, 'VOUCHER_BALANCE_CHANGED');
    await cashOut(card.id, 402, seller).expect(403);
    await ctx.http().post(`${salon}/gift-vouchers/${card.id}/cash-out`).send({}).expect(401);
    const stranger = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx.prisma.location.update({
      where: { id: other.locationId },
      data: { ...US, state: 'CA' },
    });
    await cashOut(card.id, 402, stranger).expect(404);
    await ctx
      .http()
      .post(
        `/v1/organizations/${other.orgId}/locations/${other.locationId}/gift-vouchers/${card.id}/cash-out`,
      )
      .set(stranger.auth)
      .send({ amountGrosze: 402 })
      .expect(404);
    await post(`/${card.id}/cancel`).expect(200);
    expectError((await cashOut(card.id, 402).expect(409)).body, 'VOUCHER_CANCELLED');
    // Nothing but the refund of the cancelled card went out of the till.
    expect(
      await ctx.prisma.tillMovement.findMany({
        select: { voucherRefundId: true, voucherUseId: true },
      }),
    ).toEqual([{ voucherRefundId: card.id, voucherUseId: null }]);
  });

  it('is in the files in the language of the reader', async () => {
    const card = await rest(402);
    await cashOut(card.id, 402).expect(200);
    const file = async (path: string) =>
      (await ctx.http().get(`${salon}${path}`).set(owner.auth).expect(200)).text;
    for (const locale of CSV_LOCALES) {
      const { noExpiration, cashOut: given } = US_GIFT_CARD_WORDS[locale];
      expect(await file(`/gift-vouchers/export.csv?locale=${locale}`)).toContain(noExpiration);
      expect(await file(`/gift-vouchers/uses.csv?locale=${locale}`)).toContain(given);
      expect(
        await file(`/reports/till-csv?from=${today()}&to=${today()}&locale=${locale}`),
      ).toContain(`${given}: ${card.code}`);
    }
  });
});

describe('a salon anywhere else', () => {
  it('keeps the dates and gives nothing in cash', async () => {
    await moveTo(PL);
    const validUntil = addDays(today(), 30);
    const dated = await sell({ validUntil });
    expect(dated).toMatchObject({ validUntil, status: 'active' });
    expectError(
      (await post('', { amountGrosze: 8000, validUntil: addDays(today(), -1) }).expect(400)).body,
      'VOUCHER_DATE_PAST',
    );
    const card = await rest(402);
    for (const one of [dated, card]) {
      expect(one).not.toHaveProperty('neverExpires');
      expect(one).not.toHaveProperty('cashOutGrosze');
    }
    expectError((await cashOut(card.id, 402).expect(409)).body, 'VOUCHER_CASH_OUT_LIMIT');
    expect((await till()).movements).toEqual([]);
    const csv = await ctx
      .http()
      .get(`${salon}/gift-vouchers/export.csv?locale=en`)
      .set(owner.auth)
      .expect(200);
    expect(csv.text).not.toContain('No expiration');
  });
});
