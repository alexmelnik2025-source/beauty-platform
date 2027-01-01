import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let orgId: string;
let locationId: string;
const actors = ['owner', 'manager', 'reception', 'specialist', 'otherSalon', 'client'] as const;
type Actor = (typeof actors)[number];
const auth = {} as Record<Actor, { Authorization: string }>;

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner-k02@example.com');
  auth.owner = owner.auth;
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon K02'));
  for (const actor of ['manager', 'reception', 'specialist', 'otherSalon'] as const) {
    const user = await signUp(ctx, actor.toLowerCase() + '-k02@example.com');
    auth[actor] = user.auth;
    if (actor === 'otherSalon') {
      await createOrgWithLocation(ctx, user, 'Second salon');
      continue;
    }
    if (actor === 'specialist') {
      await ctx.prisma.staffMember.create({
        data: { locationId, userId: user.userId, displayName: 'Kasia' },
      });
    }
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role: actor === 'manager' ? 'manager' : 'staff',
        staffAccess: actor === 'reception' ? 'reception' : 'specialist',
        locations: { create: { locationId } },
      },
    });
  }
  const email = 'client-k02@example.com';
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({
      email,
      code: ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1],
      clientType: 'mobile',
    })
    .expect(200);
  auth.client = { Authorization: 'Bearer ' + res.body.token };
});
afterAll(async () => {
  await ctx.app.close();
});

const cases = [
  ['owner', 200, 201, 200, 200],
  ['manager', 200, 403, 200, 200],
  ['reception', 403, 403, 200, 200],
  ['specialist', 403, 403, 200, 403],
  ['otherSalon', 404, 404, 404, 404],
  ['client', 401, 401, 401, 401],
] as const;

it.each(cases)(
  '%s: team reads, owner writes and colleague visit privacy',
  async (actor, list, create, read, cancel) => {
    const categories = '/v1/organizations/' + orgId + '/staff-categories';
    const name = 'Category ' + actor;
    await ctx.http().get(categories).set(auth[actor]).expect(list);
    await ctx
      .http()
      .post(categories)
      .set(auth[actor])
      .send({ name, permissions: { viewClientContacts: true } })
      .expect(create);
    expect(await ctx.prisma.staffCategory.count({ where: { organizationId: orgId, name } })).toBe(
      create === 201 ? 1 : 0,
    );

    const staff = await ctx.prisma.staffMember.create({
      data: { locationId, displayName: 'Ola ' + actor },
    });
    const service = await ctx.prisma.service.create({
      data: { locationId, name: 'Cut ' + actor, durationMinutes: 30, priceGrosze: 8000 },
    });
    const contact = {
      name: 'Jan Nowak',
      phone: '+4860000000' + actors.indexOf(actor),
      email: actor.toLowerCase() + '-customer@example.com',
    };
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: orgId, ...contact },
    });
    const startAt = new Date(Date.now() + 86400000);
    const endAt = new Date(startAt.getTime() + 1800000);
    const visit = await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId: staff.id,
        customerId: customer.id,
        serviceId: service.id,
        status: 'confirmed',
        source: 'manual',
        startAt,
        endAt,
        blockedUntil: endAt,
        priceGrosze: 8000,
        durationMinutes: 30,
        bufferMinutes: 0,
        note: 'Private visit note',
      },
    });
    const path =
      '/v1/organizations/' + orgId + '/locations/' + locationId + '/appointments/' + visit.id;
    const response = await ctx.http().get(path).set(auth[actor]).expect(read);
    if (read === 200) {
      expect(response.body).toMatchObject(
        actor === 'specialist'
          ? {
              customer: { name: contact.name, phone: null, email: null },
              priceGrosze: null,
              note: null,
            }
          : { customer: contact, priceGrosze: 8000, note: visit.note },
      );
    }
    if (actor === 'specialist' || read !== 200) {
      for (const value of [contact.email, contact.phone, visit.note])
        expect(response.text).not.toContain(value);
    }
    await ctx
      .http()
      .post(path + '/cancel')
      .set(auth[actor])
      .send({ version: visit.version, reason: 'Requested' })
      .expect(cancel);
    const saved = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    if (cancel === 200) expect(saved.status).toBe('cancelled');
    else expect(saved).toEqual(visit);
  },
);
