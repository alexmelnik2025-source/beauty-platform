import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, bookOnline, dayAhead, setUpSalon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

const directory = '/v1/public/locations';
const shop = '/v1/public/shop/products';

describe('H029: list parameters', () => {
  beforeAll(() => resetState(ctx));

  it.each([
    [directory, 'page', String(Number.MAX_SAFE_INTEGER)],
    [directory, 'page', '0x10'],
    [directory, 'pageSize', '1e1'],
    [directory, 'pageSize', ''],
    [directory, 'q', '   '],
    [directory, 'language', '', 'language.0'],
    [directory, 'language', 'pl,,uk', 'language.1'],
    [shop, 'page', '0x10'],
    [shop, 'pageSize', '1e1'],
  ])('rejects %s with %s="%s" at the field', async (path, field, value, issuePath = field) => {
    const res = await ctx
      .http()
      .get(path)
      .query({ [field]: value })
      .expect(400);
    expectError(res.body, 'VALIDATION_ERROR');
    expect(res.body.error.details).toMatchObject([{ path: issuePath }]);
  });

  it('still returns an empty page past the end for a valid page number', async () => {
    const res = await ctx
      .http()
      .get(directory)
      .query({ page: 100, pageSize: 50, language: 'pl, uk' })
      .expect(200);
    expect(res.body).toMatchObject({ page: 100, pageSize: 50, items: [], total: 0 });
  });
});

async function salon() {
  const owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  const base = `/v1/organizations/${org.orgId}`;
  return {
    ...org,
    auth: owner.auth,
    customers: base + '/customers',
    location: base + '/locations/' + org.locationId,
  };
}

describe('H029: customer cards', () => {
  beforeEach(() => resetState(ctx));

  it('stores the longest name and note intact and leaves them unchanged on invalid edits', async () => {
    const { customers, auth } = await salon();
    const name = 'Ł'.repeat(100);
    const note = 'Ж'.repeat(1000);
    const card = await ctx
      .http()
      .post(customers)
      .set(auth)
      .send({ name, note, phone: '+48600100200' })
      .expect(201);
    const path = customers + '/' + card.body.id;
    for (const edit of [{ name: ' ' }, { name: name + 'a' }, { note: note + 'a' }]) {
      const res = await ctx
        .http()
        .patch(path)
        .set(auth)
        .send({ version: 1, ...edit })
        .expect(400);
      expectError(res.body, 'VALIDATION_ERROR');
    }
    const saved = await ctx.http().get(path).set(auth).expect(200);
    expect(saved.body).toMatchObject({ name, note, version: 1 });
  });

  it('pages through identical names once each and keeps other salons out', async () => {
    const { orgId, customers, auth } = await salon();
    const cards = await ctx.prisma.customer.createManyAndReturn({
      select: { id: true },
      data: Array.from({ length: 203 }, (_, i) => ({
        organizationId: orgId,
        name: 'Jan',
        phone: '+' + (48600100000 + i),
      })),
    });
    const other = await signUp(ctx, 'other@example.com');
    const theirs = await createOrgWithLocation(ctx, other, 'Other');
    const foreign = await ctx.prisma.customer.create({
      data: { organizationId: theirs.orgId, name: 'Jan', phone: '+48600500500', note: 'Original' },
    });
    await ctx
      .http()
      .patch(customers + '/' + foreign.id)
      .set(auth)
      .send({ version: 1, note: 'Edit' })
      .expect(404);
    expect(await ctx.prisma.customer.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
      foreign,
    );

    const ids: string[] = [];
    for (const offset of [0, 100, 200]) {
      const page = await ctx
        .http()
        .get(customers)
        .set(auth)
        .query({ limit: 100, offset })
        .expect(200);
      expect(page.body).toHaveLength(Math.min(100, cards.length - offset));
      ids.push(...page.body.map((card: { id: string }) => card.id));
    }
    expect(ids).toEqual(cards.map((card) => card.id).sort());
  });

  it('rejects blank searches and invalid limits on both customer lists', async () => {
    const { customers, location, auth } = await salon();
    for (const path of [customers, location + '/my-clients']) {
      for (const query of [
        { limit: '' },
        { limit: 101 },
        { offset: '-1' },
        { offset: '1.5' },
        { search: '  ' },
      ]) {
        const res = await ctx.http().get(path).set(auth).query(query);
        expect.soft(res.status, path + JSON.stringify(query)).toBe(400);
      }
    }
  });
});

describe('H029: visit reviews', () => {
  beforeEach(() => resetState(ctx));

  it('rejects invalid stars and page cursors on the public and salon lists', async () => {
    const { slug, base, owner } = await setUpSalon(ctx);
    for (const query of [
      { rating: '' },
      { rating: '0x5' },
      { before: '' },
      { before: 'invalid' },
    ]) {
      const publicList = await ctx.http().get(`${directory}/${slug}/reviews`).query(query);
      const salonList = await ctx
        .http()
        .get(base + '/reviews')
        .set(owner.auth)
        .query(query);
      expect.soft(publicList.status, JSON.stringify(query)).toBe(400);
      expect.soft(salonList.status, JSON.stringify(query)).toBe(400);
    }
  });

  it('keeps a full-length review intact and admits only the 60th request at the limit', async () => {
    const salon = await setUpSalon(ctx);
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 12));
    const endAt = new Date(Date.now() - 3_600_000);
    await ctx.prisma.appointment.update({
      where: { id: appointmentId },
      data: {
        status: 'completed',
        startAt: new Date(endAt.getTime() - 1_800_000),
        endAt,
        blockedUntil: endAt,
      },
    });
    await ctx.prisma.reviewSettings.create({
      data: { locationId: salon.locationId, enabled: true },
    });
    const url = `/v1/public/appointments/${manageToken}/review`;
    const text = 'Ś'.repeat(1000);
    const write = (value: string) => ctx.http().put(url).send({ rating: 5, text: value });
    const tooLong = await write(text + '!').expect(400);
    expectError(tooLong.body, 'VALIDATION_ERROR');
    for (let i = 0; i < 59; i++) await ctx.http().get(url).expect(200);
    const texts = [text, 'Ł'.repeat(1000)];
    const replies = await Promise.all(texts.map(write));
    expect(replies.map((res) => res.status).sort()).toEqual([200, 429]);
    expectError(replies.find((res) => res.status === 429)!.body, 'RATE_LIMITED');
    const page = await ctx
      .http()
      .get(`${directory}/${salon.slug}/reviews`)
      .query({ rating: 5 })
      .expect(200);
    const accepted = replies.findIndex((res) => res.status === 200);
    expect(page.body.items).toMatchObject([{ rating: 5, text: texts[accepted] }]);
  });
});
