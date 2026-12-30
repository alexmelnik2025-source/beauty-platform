import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookOnline, CLIENT, dayAhead, drainDue, setUpSalon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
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

beforeEach(async () => {
  await resetState(ctx);
});

it('keeps the guest name literal in staff mail and the review literal in the public API', async () => {
  const salon = await setUpSalon(ctx);
  const name = 'Anna <B> & https://profile.example.org';
  const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 10), {
    ...CLIENT,
    name,
  });
  await drainDue(ctx);
  for (const recipient of [salon.owner, salon.manager, salon.kasia]) {
    const mail = ctx.mail.lastTo(recipient.email)!.outgoing;
    expect(mail.text).toContain(name);
    expect(mail.html).toContain('Anna &lt;B&gt; &amp; https://profile.example.org');
    expect(mail.html).not.toContain('<a ');
  }
  expect(ctx.mail.lastTo(CLIENT.email)!.outgoing.html).toMatch(/href="https?:\/\/[^"]+\/pl\/m\//);

  await ctx
    .http()
    .put(`${salon.base}/review-settings`)
    .set(salon.owner.auth)
    .send({ version: 0, enabled: true, requestHours: 3 })
    .expect(200);
  const yesterday = dayAhead(-1);
  const endAt = new Date(at(yesterday, 10, 30));
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: {
      startAt: new Date(at(yesterday, 10)),
      endAt,
      blockedUntil: endAt,
      status: 'completed',
    },
  });
  const text = '<b>Great cut</b> & https://review.example.org';
  await ctx
    .http()
    .put(`/v1/public/appointments/${manageToken}/review`)
    .send({ rating: 5, text })
    .expect(200);
  const page = await ctx.http().get(`/v1/public/locations/${salon.slug}/reviews`).expect(200);
  expect(page.body.items).toMatchObject([{ text }]);
  expect(page.text).not.toContain(name);
});

it('returns the original note to its salon and rejects edits from another salon', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const other = await signUp(ctx, 'other@example.com');
  const salon = await createOrgWithLocation(ctx, owner, 'Barber');
  const second = await createOrgWithLocation(ctx, other, 'Studio');
  const base = `/v1/organizations/${salon.orgId}/customers`;
  const note = '<i>Short</i> & https://notes.example.org';
  const { body } = await ctx
    .http()
    .post(base)
    .set(owner.auth)
    .send({ name: 'Anna', phone: '+48600100200', note })
    .expect(201);
  await ctx
    .http()
    .patch(`/v1/organizations/${second.orgId}/customers/${body.id}`)
    .set(other.auth)
    .send({ version: body.version, note: 'Changed' })
    .expect(404);
  const card = await ctx.http().get(`${base}/${body.id}`).set(owner.auth).expect(200);
  expect(card.body).toMatchObject({ note, version: body.version });
});
