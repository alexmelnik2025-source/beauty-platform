import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditLogResponse } from '../src/audit-log/audit-log.service';
import { registeredResponseSchema } from '../src/common/openapi';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 23: the owner's "Dziennik zmian" — who changed what, newest first. */

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;

interface Entry {
  action: string;
  entityName: string | null;
  actor: { name: string } | null;
  fields: string[] | null;
  date: string | null;
}

const log = (query: Record<string, string | number> = {}, auth = owner.auth) =>
  ctx.http().get(`/v1/organizations/${orgId}/audit-log`).query(query).set(auth);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Aleksander Owner');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
});

describe('Dziennik zmian', () => {
  it('shows who changed what, newest first, with current names and field names only', async () => {
    const service = await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201);
    await ctx
      .http()
      .patch(`${base}/services/${service.body.id}`)
      .set(owner.auth)
      .send({ version: service.body.version, name: 'Strzyżenie męskie', priceGrosze: 9900 })
      .expect(200);
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
      .expect(201);
    await ctx
      .http()
      .post(`${base}/staff/${staff.body.id}/time-off`)
      .set(owner.auth)
      .send({ start: '2027-01-11T09:00', end: '2027-01-11T17:00' })
      .expect(201);

    const res = await log().expect(200);
    const parsed = registeredResponseSchema('AuditLog').safeParse(res.body);
    expect(parsed.error?.issues ?? []).toEqual([]);
    const items = res.body.items as Entry[];
    const actions = items.map((i) => i.action);
    expect(actions.slice(0, 4)).toEqual([
      'staff.time_off_added',
      'staff.created',
      'service.updated',
      'service.created',
    ]);
    expect(actions).toContain('location.created');
    expect(items[0]).toMatchObject({ entityName: 'Kasia', actor: { name: 'Aleksander Owner' } });
    // The current name, and which fields changed — not the old or new values.
    const updated = items.find((i) => i.action === 'service.updated')!;
    expect(updated.entityName).toBe('Strzyżenie męskie');
    expect(updated.fields).toEqual(expect.arrayContaining(['name', 'priceGrosze']));
    // Not as a number or text of its own (a random id may contain the digits 9900).
    expect(JSON.stringify(res.body)).not.toMatch(/(?<![\w-])9900(?![\w-])/);
    expect(res.body.next).toBeNull();
  });

  it('pages back in time with `before`', async () => {
    for (const name of ['A', 'B', 'C']) {
      await ctx
        .http()
        .post(`${base}/services`)
        .set(owner.auth)
        .send({ name, durationMinutes: 30, priceGrosze: 1000 })
        .expect(201);
    }
    const first = await log({ limit: 2 }).expect(200);
    expect(first.body.items.map((i: Entry) => i.entityName)).toEqual(['C', 'B']);
    expect(first.body.next).toEqual(first.body.items[1].id);
    const second = await log({ limit: 2, before: first.body.next }).expect(200);
    expect(second.body.items[0].entityName).toBe('A');
  });

  it('owner only, and only the own organization', async () => {
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    expect((await log({}, manager.auth)).status).toBe(403);

    const staff = await signUp(ctx, 'staff@example.com');
    const member = await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: staff.userId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    for (const staffAccess of ['specialist', 'reception', 'specialist_pro'] as const) {
      await ctx.prisma.membership.update({ where: { id: member.id }, data: { staffAccess } });
      await log({}, staff.auth).expect(403);
    }

    const other = await signUp(ctx, 'other@example.com');
    const otherOrg = await createOrgWithLocation(ctx, other, 'Inny');
    await ctx
      .http()
      .post(`/v1/organizations/${otherOrg.orgId}/locations/${otherOrg.locationId}/services`)
      .set(other.auth)
      .send({ name: 'Cudza usługa', durationMinutes: 30, priceGrosze: 1000 })
      .expect(201);
    const snapshot = () =>
      ctx.prisma.auditLog.findMany({
        where: { organizationId: { in: [orgId, otherOrg.orgId] } },
        orderBy: { id: 'asc' },
      });
    const prior = await snapshot();
    expect((await log({}, other.auth)).status).toBe(404);
    const foreign = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: otherOrg.orgId },
    });
    await log({ before: foreign.id }).expect(404);
    expect(await snapshot()).toEqual(prior);
    const mine = await log().expect(200);
    expect(JSON.stringify(mine.body)).not.toContain('Cudza');
  });
});

it('records a drink menu edit by field name without the supplied values', async () => {
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: 1, drinkMenu: [{ name: 'Private name' }] })
    .expect(200);
  const { body } = await log({ limit: 1 }).expect(200);
  expect(body.items[0]).toMatchObject({ action: 'location.updated', fields: ['drinkMenu'] });
  expect(JSON.stringify(body)).not.toContain('Private name');
});

it('pages by event time even when transactions write out of order or share a timestamp', async () => {
  const data = {
    organizationId: orgId,
    action: 'location.updated',
    entityType: 'location',
    entityId: locationId,
  };
  const recent = new Date(Date.now() + 2000);
  const older = new Date(+recent - 1000);
  const rows = await ctx.prisma.auditLog.createManyAndReturn({
    data: [recent, recent, older].map((createdAt, i) => ({
      ...data,
      createdAt,
      id: `019bd100-0000-7000-8000-00000000000${i}`,
    })),
  });
  const expected = rows.sort((a, b) => +b.createdAt - +a.createdAt || b.id.localeCompare(a.id));
  let before: string | undefined;
  for (const row of expected) {
    const { body } = await log({ limit: 1, ...(before && { before }) }).expect(200);
    expect(body.items[0].id).toBe(row.id);
    before = body.next;
  }
});

it('identifies the organization in the export history by its current name without the search text', async () => {
  const org = `/v1/organizations/${orgId}`;
  const contact = { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' };
  const { body: card } = await ctx
    .http()
    .post(`${org}/customers`)
    .set(owner.auth)
    .send(contact)
    .expect(201);
  await ctx
    .http()
    .get(`${org}/customers/export.csv`)
    .query({ search: contact.email })
    .set(owner.auth)
    .expect(200);
  await ctx
    .http()
    .post(`${org}/customers/${card.id}/anonymize`)
    .set(owner.auth)
    .send({ version: card.version })
    .expect(200);
  await ctx.http().patch(org).set(owner.auth).send({ name: 'Barber Warszawa' }).expect(200);

  const { body } = await log().expect(200);
  for (const value of Object.values(contact)) expect(JSON.stringify(body)).not.toContain(value);
  const items = body.items as Entry[];
  for (const action of ['customers.exported', 'organization.created', 'organization.updated']) {
    expect(items.find((entry) => entry.action === action)).toMatchObject({
      action,
      entityName: 'Barber Warszawa',
      actor: { name: 'Aleksander Owner' },
    });
  }
});

it('retains the actor after removal and erases customer details from the entire response', async () => {
  const org = `/v1/organizations/${orgId}`;
  const user = await signUp(ctx, 'staff@example.com', 'Kasia Kowalska');
  const member = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'manager',
      locations: { create: [{ locationId }] },
    },
  });
  const contact = { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' };
  const { body: card } = await ctx
    .http()
    .post(`${org}/customers`)
    .set(user.auth)
    .send(contact)
    .expect(201);
  const path = `${org}/customers/${card.id}`;
  const { body: changed } = await ctx
    .http()
    .patch(path)
    .set(owner.auth)
    .send({ ...contact, version: card.version, note: Object.values(contact).join(' ') })
    .expect(200);
  await ctx.http().delete(`${org}/members/${member.id}`).set(owner.auth).expect(204);
  const created = {
    action: 'customer.created',
    actor: { id: user.userId, name: 'Kasia Kowalska' },
  };
  expect((await log().expect(200)).body.items).toContainEqual(
    expect.objectContaining({ ...created, entityName: contact.name }),
  );
  await ctx
    .http()
    .post(`${path}/anonymize`)
    .set(owner.auth)
    .send({ version: changed.version })
    .expect(200);
  const { body } = await log().expect(200);
  expect(body.items).toContainEqual(expect.objectContaining(created));
  for (const value of Object.values(contact)) expect(JSON.stringify(body)).not.toContain(value);
});

it('keeps Warsaw schedule days and exact instants through both clock changes', async () => {
  const { body: staff } = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Ola', serviceIds: [] })
    .expect(201);
  const days = ['2027-03-28', '2027-10-31'];
  for (const day of days) {
    await ctx
      .http()
      .put(`${base}/staff/${staff.id}/working-hours/overrides/${day}`)
      .set(owner.auth)
      .send({ intervals: [{ start: '10:00', end: '16:00' }] })
      .expect(200);
  }
  const instants = [
    '2027-03-28T00:59:59.999Z',
    '2027-03-28T01:00:00.000Z',
    '2027-10-31T00:30:00.000Z',
    '2027-10-31T01:30:00.000Z',
  ];
  await ctx.prisma.auditLog.createMany({
    data: instants.map((at) => ({
      organizationId: orgId,
      createdAt: new Date(at),
      entityType: 'location',
      entityId: locationId,
      action: 'location.updated',
    })),
  });
  const page: AuditLogResponse = (await log().expect(200)).body;
  expect(page.items.filter((e) => e.action === 'staff.override_set').map((e) => e.date)).toEqual(
    days.reverse(),
  );
  const at = page.items
    .filter((e) => e.action === 'location.updated')
    .map((e) => e.at)
    .reverse();
  expect(at).toEqual(instants);
  const fmt = new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Warsaw',
  });
  expect(at.map((t) => fmt.format(new Date(t)))).toEqual(['01:59', '03:00', '02:30', '02:30']);
});

it('walks 50,000 entries including timestamp ties while services are being created', async () => {
  const count = await ctx.prisma.auditLog.count({ where: { organizationId: orgId } });
  // Groups of 137 force ties across 100-row page boundaries.
  await ctx.prisma.$executeRaw`
    INSERT INTO audit_log (id, organization_id, actor_user_id, action, entity_type, entity_id, created_at)
    SELECT gen_random_uuid(), ${orgId}::uuid, ${owner.userId}::uuid, 'location.updated', 'location', ${locationId}::uuid,
           now() - (1 + n/137) * interval '1 second'
    FROM generate_series(1, ${50_000 - count}::int) n
  `;
  const original = await ctx.prisma.auditLog.findMany({
    where: { organizationId: orgId },
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  expect(original).toHaveLength(50_000);
  let before: string | undefined;
  for (let i = 0; i < original.length; i += 100) {
    const [res] = await Promise.all([
      log({ limit: 100, ...(before && { before }) }).expect(200),
      i % 5_000 === 100
        ? ctx
            .http()
            .post(`${base}/services`)
            .set(owner.auth)
            .send({ name: 'Cut ' + i, durationMinutes: 30, priceGrosze: 1000 })
            .expect(201)
        : null,
    ]);
    const page: AuditLogResponse = res.body;
    expect(page.items.map((row) => row.id)).toEqual(
      original.slice(i, i + 100).map((row) => row.id),
    );
    expect(page.next).toBe(i + 100 < original.length ? original[i + 99]!.id : null);
    before = page.next ?? undefined;
  }
  expect(await ctx.prisma.auditLog.count({ where: { organizationId: orgId } })).toBe(50_010);
}, 120_000);
