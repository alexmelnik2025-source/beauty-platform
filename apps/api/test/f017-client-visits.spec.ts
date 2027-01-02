import { afterAll, beforeAll, expect, it } from 'vitest';
import { WaitlistService } from '../src/waitlist/waitlist.service';
import { at, bookOnline, CLIENT, dayAhead, setUpSalon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin } from './market-fixture';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

it('moving then cancelling frees each day for its own waiting client and updates both calendars', async () => {
  await resetState(ctx);
  const salon = await setUpSalon(ctx);
  const { base, staffId, serviceId, slug, owner, kasia } = salon;
  // The specialist works in this salon, so its calendar is open to them.
  const works = await ctx.prisma.membership.findFirstOrThrow({ where: { userId: kasia.userId } });
  await ctx.prisma.membership.update({
    where: { id: works.id },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  const from = dayAhead(4);
  const to = dayAhead(5);
  for (const date of [from, to]) {
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours/overrides/${date}`)
      .set(owner.auth)
      .send({ intervals: [{ start: '09:00', end: '09:30' }] })
      .expect(200);
  }
  const { appointmentId: id } = await bookOnline(ctx, salon, at(from, 9));
  const client = await clientLogin(ctx, CLIENT.email);
  const path = '/v1/client/appointments';
  const queue = '/v1/client/waitlist';
  const waitlist = ctx.app.get(WaitlistService);
  const noon = Date.parse(at(dayAhead(0), 12));
  const other = await signUp(ctx, 'other@example.com');
  const org = await createOrgWithLocation(ctx, other, 'Other');
  const otherBase = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;

  async function wait(date: string, name: string) {
    const auth = await clientLogin(ctx, name.toLowerCase() + '@example.com');
    await ctx
      .http()
      .post(`${queue}/locations/${slug}`)
      .set(auth)
      .send({ date, name, serviceId, staffId, locale: 'pl', acceptTerms: true })
      .expect(201);
    const list = await ctx.http().get(queue).set(auth).expect(200);
    expect(list.body.items).toMatchObject([{ date, status: 'waiting' }]);
    return auth;
  }

  async function accept(auth: typeof client, date: string, phone: string) {
    expect(await waitlist.sweep(noon)).toBe(1);
    const list = await ctx.http().get(queue).set(auth).expect(200);
    expect(list.body.items).toMatchObject([{ status: 'offered', offer: { date, time: '09:00' } }]);
    const entryId = list.body.items[0].id as string;
    await ctx.http().post(`${otherBase}/waitlist/${entryId}/remove`).set(other.auth).expect(404);
    await ctx.http().post(`${queue}/${entryId}/confirm`).set(auth).send({ phone }).expect(200);
    const visits = await ctx.http().get(path).set(auth).expect(200);
    expect(visits.body.items).toMatchObject([{ date, time: '09:00', status: 'confirmed' }]);
    return visits.body.items[0].id as string;
  }

  const first = await wait(from, 'Bob');
  await ctx
    .http()
    .post(`${path}/${id}/reschedule`)
    .set(client)
    .send({ start: at(to, 9) })
    .expect(200);
  const firstId = await accept(first, from, '+48600111222');
  const second = await wait(to, 'Carol');
  expect(await waitlist.sweep(noon)).toBe(0);
  for (const user of [owner, kasia]) {
    const calendar = await ctx
      .http()
      .get(base + '/calendar')
      .query({ from, to })
      .set(user.auth)
      .expect(200);
    expect(calendar.body.appointments).toMatchObject([
      { id: firstId, start: at(from, 9), status: 'confirmed' },
      { id, start: at(to, 9), status: 'confirmed' },
    ]);
  }

  await ctx.http().post(`${path}/${id}/cancel`).set(client).send({}).expect(200);
  const secondId = await accept(second, to, '+48600111333');
  expect((await ctx.http().get(path).set(client).expect(200)).body.items).toEqual([]);
  const past = await ctx.http().get(path).query({ scope: 'past' }).set(client).expect(200);
  expect(past.body.items).toMatchObject([{ id, date: to, status: 'cancelled' }]);
  for (const user of [owner, kasia]) {
    const calendar = await ctx
      .http()
      .get(base + '/calendar')
      .query({ from, to })
      .set(user.auth)
      .expect(200);
    expect(calendar.body.appointments).toHaveLength(3);
    expect(calendar.body.appointments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstId, start: at(from, 9), status: 'confirmed' }),
        expect.objectContaining({ id, start: at(to, 9), status: 'cancelled' }),
        expect.objectContaining({ id: secondId, start: at(to, 9), status: 'confirmed' }),
      ]),
    );
  }
  const final = await ctx
    .http()
    .get(base + '/waitlist')
    .set(owner.auth)
    .expect(200);
  expect(final.body.items).toMatchObject([
    { date: from, status: 'booked' },
    { date: to, status: 'booked' },
  ]);
});
