import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string, locationId: string, base: string;
const date = localToday(Date.now(), 'Europe/Warsaw');
const vat = { vatPayer: true, serviceVatPercent: 8, productVatPercent: 23 };
const unset = { commissionPercent: null };
const fixed = { commissionPercent: 42.5 };
const personal = {
  phone: '+48600123456',
  email: 'private@example.com',
  note: 'Private preference',
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}/reports`;
});

// These strict schemas also generate the published OpenAPI responses. The private
// rate-steps and individual PATCH endpoints return the same team view as bulk PATCH.
function matches(schema: string, expected: object) {
  return ({ body, text }: { body: unknown; text: string }) => {
    expect(registeredResponseSchema(schema).safeParse(body).error?.issues ?? [], schema).toEqual(
      [],
    );
    expect(body).toMatchObject(expected);
    for (const value of [...Object.values(personal), owner.userId])
      expect(text).not.toContain(value);
  };
}

const reads = [
  ['', { from: date, to: date }],
  ['/day-summary', { date }],
  ['/day-net', { date }],
  ['/day-report', { date }],
  ['/vat-settings', {}],
  ['/commissions', {}],
  ['/rate-steps', {}],
] as const;

const get = (path: string) =>
  ctx
    .http()
    .get(base + path)
    .set(owner.auth)
    .expect(200);

it.each([false, true])('checks period and daily receipts, paid visit = %s', async (paid) => {
  if (paid) {
    const staff = await ctx.prisma.staffMember.create({
      data: { locationId, displayName: 'Ola', commissionPermille: 400 },
    });
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Jan', ...personal },
    });
    const service = await ctx.prisma.service.create({
      data: { locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 10000 },
    });
    const startAt = new Date(zonedToInstant(date, 600, 'Europe/Warsaw'));
    const endAt = new Date(+startAt + 30 * 60000);
    await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId: staff.id,
        customerId: customer.id,
        serviceId: service.id,
        startAt,
        endAt,
        blockedUntil: endAt,
        status: 'completed',
        source: 'manual',
        durationMinutes: 30,
        bufferMinutes: 0,
        priceGrosze: 10000,
        paidAt: endAt,
        paymentMethod: 'card',
      },
    });
  }
  const revenueGrosze = paid ? 10000 : 0;
  const commissionGrosze = paid ? 4000 : 0;
  await get('')
    .query({ from: date, to: date })
    .expect(
      matches('SalonReport', {
        totals: { revenueGrosze, paid: Number(paid) },
        topClients: paid ? [{ name: 'Jan' }] : [],
      }),
    );
  await get('/day-summary')
    .query({ date })
    .expect(
      matches('DaySummary', {
        date,
        totalGrosze: revenueGrosze,
        staff: paid ? [{ commissionGrosze }] : [],
      }),
    );
  await get('/day-net')
    .query({ date })
    .expect(matches('DayNet', { date, revenueGrosze, commissionGrosze, vatPayer: null }));
  await get('/day-report')
    .query({ date })
    .expect(
      matches('DayReport', {
        date,
        revenueGrosze,
        commissionGrosze,
        staff: paid ? [{ rows: [{ customer: 'Jan', note: null }] }] : [],
      }),
    );
});

it('checks unset and saved VAT and both commission views through rate changes', async () => {
  const settings = '/vat-settings';
  await get(settings).expect(matches('VatSettings', { configured: false, vatPayer: null }));
  const save = (body: object) =>
    ctx
      .http()
      .put(base + settings)
      .set(owner.auth)
      .send(body)
      .expect(200);
  await save({ vatPayer: false, serviceVatPercent: null, productVatPercent: null }).expect(
    matches('VatSettings', { configured: true, vatPayer: false }),
  );
  await save(vat).expect(matches('VatSettings', vat));
  await get(settings).expect(matches('VatSettings', vat));
  await get('/commissions').expect(matches('StaffCommissions', { staff: [] }));
  await get('/rate-steps').expect(matches('TeamRates', { staff: [] }));
  const { id: staffId } = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Ola' },
  });
  const team = (rule: object) => ({ staff: [{ staffId, ...rule }] });
  const url = base + '/commissions/' + staffId;
  const put = (body: object) => ctx.http().put(url).set(owner.auth).send(body).expect(200);
  await put(fixed).expect(matches('StaffCommissions', team(fixed)));
  await get('/commissions').expect(matches('StaffCommissions', team(fixed)));
  await put(unset).expect(matches('StaffCommissions', team(unset)));
  const plan = {
    ratePlan: {
      wholeMonth: true,
      steps: [
        { fromGrosze: 0, percent: 40 },
        { fromGrosze: 20000, percent: 45 },
      ],
    },
  };
  await ctx
    .http()
    .patch(url)
    .set(owner.auth)
    .send(plan)
    .expect(200)
    .expect(matches('TeamRates', team(plan)));
  await get('/rate-steps').expect(matches('TeamRates', team(plan)));
  const share = (before: object) =>
    ctx
      .http()
      .patch(base + '/commissions')
      .set(owner.auth)
      .send({ rule: fixed, staff: [{ staffId, before }] });
  expectError((await share(unset).expect(409)).body, 'COMMISSION_CHANGED');
  await share(plan)
    .expect(200)
    .expect(matches('TeamRates', team(fixed)));
  await ctx
    .http()
    .patch(url)
    .set(owner.auth)
    .send(unset)
    .expect(200)
    .expect(matches('TeamRates', team(unset)));
  await get('/commissions').expect(matches('StaffCommissions', team(unset)));
});

it('rejects invalid dates and missing VAT rates', async () => {
  for (const path of ['', '/day-summary', '/day-net', '/day-report']) {
    const result = await ctx
      .http()
      .get(base + path)
      .set(owner.auth)
      .query(path ? { date: '2026-02-30' } : { from: date, to: 'invalid' })
      .expect(400);
    expectError(result.body, 'VALIDATION_ERROR');
  }
  expectError(
    (
      await ctx
        .http()
        .put(base + '/vat-settings')
        .set(owner.auth)
        .send({ vatPayer: true })
        .expect(400)
    ).body,
    'VALIDATION_ERROR',
  );
});

it('refuses foreign locations on every route without changing VAT or rates', async () => {
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.com'), 'Other');
  const foreign = base.replace(locationId, other.locationId);
  const { id: staffId } = await ctx.prisma.staffMember.create({
    data: { locationId: other.locationId, displayName: 'Foreign staff' },
  });
  for (const [path, query] of reads) {
    const result = await ctx
      .http()
      .get(foreign + path)
      .set(owner.auth)
      .query(query)
      .expect(404);
    expectError(result.body, 'NOT_FOUND');
    expect(result.text).not.toContain('Foreign staff');
  }
  const url = foreign + '/commissions/' + staffId;
  for (const [method, path, body] of [
    ['put', foreign + '/vat-settings', vat],
    ['put', url, fixed],
    ['patch', url, fixed],
    ['patch', foreign + '/commissions', { rule: fixed, staff: [{ staffId, before: unset }] }],
  ] as const) {
    const result = await ctx.http()[method](path).set(owner.auth).send(body).expect(404);
    expectError(result.body, 'NOT_FOUND');
  }
  expect(await ctx.prisma.vatSetting.count({ where: { locationId: other.locationId } })).toBe(0);
  expect(await ctx.prisma.staffMember.findUniqueOrThrow({ where: { id: staffId } })).toMatchObject({
    commissionPermille: null,
  });
});
