import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AppointmentResponse } from '../src/booking/appointments.service';
import { at, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let salon: Salon;
let mine: string, other: string;
const day = dayAhead(-1);
const phone = '+48600100200';
const paymentNote = 'Check with reception';

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  const { orgId, locationId, kasia, serviceId } = salon;
  await ctx.prisma.membership.update({
    where: { userId_organizationId: { userId: kasia.userId, organizationId: orgId } },
    data: {
      locations: { create: { locationId } },
      permissionOverrides: { changeOwnAppointments: false },
    },
  });
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Jan', phone },
  });
  async function visit(staffId: string) {
    const endAt = new Date(at(day, 10, 30));
    const row = await ctx.prisma.appointment.create({
      data: {
        locationId,
        serviceId,
        staffId,
        customerId: customer.id,
        source: 'online',
        status: 'completed',
        startAt: new Date(at(day, 10)),
        endAt,
        blockedUntil: endAt,
        durationMinutes: 30,
        bufferMinutes: 0,
        note: 'Visit note',
        wishNote: 'Quiet',
        priceGrosze: 8000,
        owedGrosze: 6200,
        events: {
          create: [
            {
              type: 'confirmed',
              actor: 'customer',
              data: { source: 'online', payNotice: true, owedGrosze: 6200 },
            },
            {
              type: 'completed',
              actor: 'system',
              data: { automatic: true, from: 'confirmed', to: 'completed', bonusGrosze: 250 },
            },
            { type: 'tip', actor: 'staff', data: { from: 450, to: 0 } },
          ],
        },
      },
    });
    await ctx
      .http()
      .post(`${salon.base}/appointments/${row.id}/payment`)
      .set(salon.owner.auth)
      .send({
        version: row.version,
        paid: true,
        paymentNote,
        checkout: { method: 'cash', tipGrosze: 750, totalGrosze: 8750 },
      })
      .expect(200);
    return row.id;
  }
  mine = await visit(salon.staffId);
  other = await visit(salon.otherStaffId);
});

afterAll(async () => {
  await ctx.app.close();
});

const hidden = {
  customer: { name: 'Jan', phone: null },
  priceGrosze: null,
  discountGrosze: null,
  tipGrosze: 0,
  owedGrosze: null,
  paymentNote: null,
};

it('hides amounts throughout a read-only visit, including the payment and tip history', async () => {
  const { base, kasia, owner } = salon;
  const path = `${base}/appointments/${mine}`;
  const detail = await ctx.http().get(path).set(kasia.auth).expect(200);
  expect(detail.body).toMatchObject({ ...hidden, note: 'Visit note' });
  expect(detail.body.history).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'confirmed', data: { source: 'online', payNotice: true } }),
      expect.objectContaining({
        type: 'completed',
        data: { automatic: true, from: 'confirmed', to: 'completed' },
      }),
      expect.objectContaining({ type: 'tip', data: null }),
      expect.objectContaining({ type: 'paid', data: null }),
    ]),
  );
  expect(JSON.stringify(detail.body.history)).not.toContain('Grosze');

  const full = await ctx.http().get(path).set(owner.auth).expect(200);
  expect(full.body).toMatchObject({
    customer: { phone },
    priceGrosze: 8000,
    tipGrosze: 750,
    owedGrosze: 6200,
    paymentNote,
  });
  expect(full.body.history).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'tip', data: { from: 450, to: 0 } }),
      expect.objectContaining({
        type: 'paid',
        data: expect.objectContaining({ to: expect.objectContaining({ tipGrosze: 750 }) }),
      }),
    ]),
  );
});

it('keeps contacts, notes and money private in the calendar, list and colleague detail', async () => {
  const { base, kasia } = salon;
  const colleague = {
    ...hidden,
    id: other,
    note: null,
    wishes: { note: null },
    paidAt: null,
    paymentMethod: null,
  };
  for (const path of ['calendar', 'appointments']) {
    const { body } = await ctx
      .http()
      .get(`${base}/${path}`)
      .set(kasia.auth)
      .query({ from: day, to: day })
      .expect(200);
    const visits: AppointmentResponse[] = body.appointments ?? body;
    expect(visits.find((v) => v.id === mine)).toMatchObject(hidden);
    expect(visits.find((v) => v.id === other)).toMatchObject(colleague);
  }
  const detail = await ctx.http().get(`${base}/appointments/${other}`).set(kasia.auth).expect(200);
  expect(detail.body).toMatchObject({ ...colleague, history: [] });
});

it('does not expose a visit in another salon or change its stored payment', async () => {
  const stranger = await signUp(ctx, 'other-owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, stranger, 'Other');
  const path = `/v1/organizations/${orgId}/locations/${locationId}/appointments/${mine}`;
  await ctx.http().get(path).set(stranger.auth).expect(404);
  const stored = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: mine } });
  expect(stored).toMatchObject({ tipGrosze: 750, paymentNote, priceGrosze: 8000 });
});
