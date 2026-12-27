import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';
import { serializable } from '../src/common/serializable';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Input no screen sends, but a broken app, a pasted text or a bot does: a clear answer, no 500. */

let ctx: TestContext;
let owner: SignedInUser;
let slug: string;
let org: string;
let base: string;
let locationId: string;

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const salon = await createOrgWithLocation(ctx, owner, 'Barber');
  ({ slug, locationId } = salon);
  org = `/v1/organizations/${salon.orgId}`;
  base = `${org}/locations/${locationId}`;
});
afterAll(async () => {
  await ctx.app.close();
});

const NUL = '\u0000';

describe('A NUL character', () => {
  it.each([
    ['q', () => ctx.http().get('/v1/public/shop/products?q=%00')],
    ['city', () => ctx.http().get('/v1/public/shop/products?city=War%00szawa')],
    ['path', () => ctx.http().get(`/v1/public/locations/${slug}%00`)],
    ['path', () => ctx.http().get(`/v1/public/locations/${slug}/gift-vouchers/AB%00CD`)],
    [
      'email',
      () =>
        ctx
          .http()
          .post('/v1/auth/login')
          .send({ email: `a${NUL}@b.pl`, password: 'x' }),
    ],
    [
      'name',
      () =>
        ctx
          .http()
          .post(`${base}/products`)
          .set(owner.auth)
          .send({ name: `Wosk${NUL}`, priceGrosze: 1 }),
    ],
    [
      'tags.1',
      () =>
        ctx
          .http()
          .post(`${org}/customers`)
          .set(owner.auth)
          .send({ name: 'Jan', phone: '+48500600700', tags: ['a', NUL] }),
    ],
    ['search', () => ctx.http().get(`${org}/customers?search=%00`).set(owner.auth)],
    ['supplier', () => ctx.http().get(`${base}/products/export.csv?supplier=a%00`).set(owner.auth)],
  ])('in "%s" is refused like any other invalid field', async (path, request) => {
    const res = await request();
    expect(res.status).toBe(400);
    expectError(res.body, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([{ path, message: expect.any(String) }]);
  });

  it('leaves the text "%00" and a deeply nested body alone', async () => {
    await ctx.http().get('/v1/public/shop/products?q=50%2500').expect(200);
    const deep = '['.repeat(20_000) + ']'.repeat(20_000);
    await ctx
      .http()
      .post('/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(`{"email":${deep},"password":"x"}`)
      .expect(400);
  });
});

it.each([
  ['too long', JSON.stringify({ email: 'a'.repeat(200_000), password: 'x' }), 413],
  ['cut off', '{"email": "a', 400],
])('answers clearly to a body that is %s', async (_, body, status) => {
  const res = await ctx
    .http()
    .post('/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send(body);
  expect(res.status).toBe(status);
});

it('answers clearly to a charset it does not know', async () => {
  const res = await ctx
    .http()
    .post('/v1/auth/login')
    .set('Content-Type', 'application/json; charset=x-unknown')
    .send('{}');
  expect(res.status).toBe(415);
});

it('drops half of an emoji cut in the middle, instead of failing or keeping a broken sign', async () => {
  const res = await ctx
    .http()
    .post(`${base}/products`)
    .set(owner.auth)
    .send({ name: 'Wosk \ud83e', priceGrosze: 1 })
    .expect(201);
  expect(res.body.name).toBe('Wosk');
});

it.each([2 ** 31, 1e10])('refuses the version %d, more than a column holds', async (version) => {
  const { body: staff } = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Ola' })
    .expect(201);
  const res = await ctx
    .http()
    .patch(`${base}/staff/${staff.id}`)
    .set(owner.auth)
    .send({ displayName: 'Ola', version });
  expect(res.status).toBe(400);
  expectError(res.body, 'VALIDATION_ERROR');
});

it.each(['staffId=Ola', 'staffId=1&staffId=2', 'staffId='])(
  'answers a statement for "%s" like for a specialist who is not there',
  async (query) => {
    const res = await ctx.http().get(`${base}/my-statement?month=2026-11&${query}`).set(owner.auth);
    expect(res.status).toBe(404);
  },
);

describe('Work that must be alone (serializable)', () => {
  const day = new Date('2026-01-02');
  const movement = (amountGrosze: number) => ({
    locationId,
    date: day,
    kind: 'in' as const,
    amountGrosze,
    note: 'x',
    createdByName: 'x',
  });

  it('runs again when PostgreSQL finds the conflict only at COMMIT, and writes once', async () => {
    const prisma = ctx.app.get(PrismaService);
    let runs = 0;
    let arrived = 0;
    let open = () => {};
    const both = new Promise<void>((resolve) => (open = resolve));
    // Each adds "how much there is + 1": 1 and 2 when one runs after the other, else 1 and 1.
    const add = () =>
      serializable(prisma, async (tx) => {
        runs += 1;
        const { _sum } = await tx.tillMovement.aggregate({
          where: { locationId, date: day },
          _sum: { amountGrosze: true },
        });
        await tx.tillMovement.create({ data: movement((_sum.amountGrosze ?? 0) + 1) });
        arrived += 1;
        if (arrived === 2) open();
        await both;
      });
    await Promise.all([add(), add()]);
    expect(runs).toBe(3);
    const rows = await prisma.tillMovement.findMany({ where: { locationId, date: day } });
    expect(rows.map((r) => r.amountGrosze).sort()).toEqual([1, 2]);
  });

  it('does not run again after a lost connection: the work may have been committed', async () => {
    let runs = 0;
    const prisma = {
      $transaction: async () => {
        runs += 1;
        throw Object.assign(new Error('gone'), { code: 'P1017' });
      },
    } as unknown as PrismaService;
    await expect(serializable(prisma, async () => 1)).rejects.toThrow('gone');
    expect(runs).toBe(1);
  });

  it('closes the till once when the first COMMIT is refused without a Prisma code', async () => {
    const prisma = ctx.app.get(PrismaService);
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    const refused = Object.assign(new Error('TransactionWriteConflict'), {
      name: 'DriverAdapterError',
      cause: { originalCode: '40001', kind: 'TransactionWriteConflict' },
    });
    const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
      work: (tx: unknown) => Promise<unknown>,
      options: unknown,
    ) =>
      real(async (tx: unknown) => {
        await work(tx);
        throw refused; // rolls everything back, as the refused COMMIT does
      }, options)) as unknown as typeof prisma.$transaction);
    const date = new Date().toISOString().slice(0, 10);
    const res = await ctx
      .http()
      .put(`${base}/reports/till-close`)
      .set(owner.auth)
      .send({ date, countedCashGrosze: 500 });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(await prisma.tillClose.findMany({ where: { locationId } })).toMatchObject([
      { countedCashGrosze: 500 },
    ]);
  });
});
