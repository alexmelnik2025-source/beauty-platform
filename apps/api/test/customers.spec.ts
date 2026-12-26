import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { localToday } from '../src/scheduling/time';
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
let orgId: string;
let locationId: string;
let base: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/customers`;
});

const add = (data: object) => ctx.http().post(base).set(owner.auth).send(data);
const list = async (query: object) =>
  (await ctx.http().get(base).set(owner.auth).query(query).expect(200)).body;
const csv = async (query: object = {}) =>
  (await ctx.http().get(`${base}/export.csv`).set(owner.auth).query(query).expect(200)).text;

describe('salon clients', () => {
  it.each(['email', 'phone'])('resolves concurrent creates with the same %s', async (field) => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        add({
          name: 'Anna',
          phone: field === 'phone' ? '+48 (600) 100-200' : `+4860010020${i}`,
          email:
            field === 'email' ? (i % 2 ? '  Anna@Example.COM  ' : 'anna@example.com') : undefined,
        }),
      ),
    );
    const created = responses.filter((r) => r.status === 201);
    expect(created).toHaveLength(1);
    const id = created[0]!.body.id;
    for (const response of responses.filter((r) => r.status !== 201)) {
      expect(response.status).toBe(409);
      expectError(
        response.body,
        field === 'phone' ? 'CUSTOMER_PHONE_EXISTS' : 'CUSTOMER_EMAIL_EXISTS',
      );
      expect(response.body.error.details).toEqual([{ path: 'customerId', message: id }]);
    }
    expect(await list({})).toEqual([expect.objectContaining({ id })]);
    expect(
      await ctx.prisma.auditLog.count({
        where: { organizationId: orgId, action: 'customer.created' },
      }),
    ).toBe(1);
  });

  it('searches names and literal symbols without turning phone separators into a match for everyone', async () => {
    const client = { name: 'Анна-Марія 10%_VIP', phone: '+48600100200' };
    await add(client).expect(201);
    await add({ name: 'Ola', phone: client.phone, allowDuplicatePhone: true }).expect(201);
    for (const search of ['анна', '%', '_', '-']) {
      expect(await list({ search })).toEqual([expect.objectContaining(client)]);
    }
    expect(await list({ search: '100-20' })).toHaveLength(2);
  });

  it('keeps phone and tag search when filtering birthdays, including in the CSV', async () => {
    const birthday = localToday(Date.now(), 'Europe/Warsaw').slice(5);
    const client = { name: 'Anna', phone: '+48600100200', birthday, tags: ['VIP'] };
    await add(client).expect(201);
    await add({ name: 'Ola', phone: '+48600100201', birthday }).expect(201);
    for (const search of ['(600) 100-200', 'VIP']) {
      const query = { search, birthdayDays: 1 };
      expect.soft(await list(query)).toEqual([expect.objectContaining(client)]);
      expect.soft(await csv(query)).toContain('"Anna"');
    }
  });

  it('uses the same latest consent in the card, list and CSV even within one millisecond', async () => {
    const { body } = await add({ name: 'Anna', phone: '+48600100200' }).expect(201);
    const createdAt = new Date();
    await ctx.prisma.consentRecord.createMany({
      data: [true, false].map((granted, i) => ({
        id: `01900000-0000-7000-8000-00000000000${i}`,
        customerId: body.id,
        version: '1',
        type: 'marketing' as const,
        granted,
        createdAt,
      })),
    });
    expect(await list({ marketing: 'yes' })).toEqual([]);
    expect(await csv({ marketing: 'yes' })).not.toContain('"Anna"');
    const card = await ctx.http().get(`${base}/${body.id}`).set(owner.auth).expect(200);
    expect.soft(card.body.marketingConsent).toBe(false);
    expect(await csv({ lang: 'en' })).toContain(';"no";');
  });

  it('keeps erased cards out of search and the full export and refuses edits', async () => {
    const { body } = await add({
      name: 'Anna',
      phone: '+48600100200',
      email: 'anna@example.com',
    }).expect(201);
    const url = `${base}/${body.id}`;
    await ctx
      .http()
      .post(`${url}/anonymize`)
      .set(owner.auth)
      .send({ version: body.version })
      .expect(200);
    for (const search of [body.name, body.email, body.phone]) {
      expect(await list({ search })).toEqual([]);
    }
    const edit = await ctx
      .http()
      .patch(url)
      .set(owner.auth)
      .send({ version: body.version + 1, name: body.name })
      .expect(409);
    expectError(edit.body, 'CUSTOMER_ANONYMIZED');
    expect((await csv()).trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('exports all 5,000 matching clients with formulas quoted as text', async () => {
    await ctx.prisma.customer.createMany({
      data: Array.from({ length: 5000 }, (_, i) => ({
        organizationId: orgId,
        name: `Client ${i}`,
        phone: `+48600${100000 + i}`,
        note: '=1+2',
      })),
    });
    const lines = (await csv({ search: 'Client' })).trimEnd().split('\r\n').slice(1);
    expect(lines).toHaveLength(5000);
    expect(new Set(lines).size).toBe(5000);
    expect(lines.every((line) => line.endsWith(`;"'=1+2"`))).toBe(true);
  });

  it('denies list, contact search and CSV to a specialist without contact access', async () => {
    const staff = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: staff.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    const client = { name: 'Anna', phone: '+48600100200', email: 'anna@example.com' };
    await add(client).expect(201);
    for (const search of ['', client.phone, client.email]) {
      await ctx.http().get(base).set(staff.auth).query({ search }).expect(403);
    }
    await ctx.http().get(`${base}/export.csv`).set(staff.auth).expect(403);
  });

  it('returns 404 for another organization or its client and leaves the card unchanged', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const org = await createOrgWithLocation(ctx, other, 'Other');
    const foreign = `/v1/organizations/${org.orgId}/customers`;
    const client = { name: 'Anna', phone: '+48600100200', email: 'anna@example.com' };
    const { body } = await ctx.http().post(foreign).set(other.auth).send(client).expect(201);
    await ctx.http().get(foreign).set(owner.auth).expect(404);
    await ctx.http().get(`${foreign}/export.csv`).set(owner.auth).expect(404);
    await ctx.http().get(`${base}/${body.id}`).set(owner.auth).expect(404);
    await ctx
      .http()
      .patch(`${base}/${body.id}`)
      .set(owner.auth)
      .send({ version: body.version, name: 'Changed' })
      .expect(404);
    expect(await ctx.prisma.customer.findUnique({ where: { id: body.id } })).toMatchObject({
      ...client,
      version: body.version,
    });
    await add(client).expect(201);
  });
});
