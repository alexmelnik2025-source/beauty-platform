import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { AppointmentResponse } from '../src/booking/booking.responses';
import type {
  BookingConfirmedResponse,
  HoldResponse,
} from '../src/booking/public-booking.responses';
import type {
  AvailabilityResponse,
  PublicLocationResponse,
} from '../src/scheduling/public.responses';
import { addDays, isoWeekday, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  codeFromEmail,
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

// The booking.spec.ts salon catalogue, with cleanup time and a different haircut rate/length for Ola.
const catalogue = [
  { name: 'Strzyżenie męskie', durationMinutes: 45, bufferMinutes: 15, priceGrosze: 9000 },
  { name: 'Strzyżenie + broda', durationMinutes: 75, bufferMinutes: 15, priceGrosze: 14000 },
  { name: 'Broda', durationMinutes: 30, bufferMinutes: 0, priceGrosze: 6000 },
] as const;
const team = ['Kasia', 'Ola', 'Alex'] as const;
const [cut, combo, beard] = catalogue;
type Service = (typeof catalogue)[number];
type Staff = (typeof team)[number];
const tz = 'Europe/Warsaw';
const client = {
  name: 'Anna FQ',
  phone: '+48600111222',
  email: 'anna-fq@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let org: Awaited<ReturnType<typeof createOrgWithLocation>>;
let base: string;
let pub: string;
let day: string;
const serviceIds = new Map<Service, string>();
const staffIds = new Map<Staff, string>();
const at = (minute: number, date = day) => new Date(zonedToInstant(date, minute, tz)).toISOString();
const post = (path: string, data: object) =>
  ctx
    .http()
    .post(base + path)
    .set(owner.auth)
    .send(data);
const put = (path: string, data: object) =>
  ctx
    .http()
    .put(base + path)
    .set(owner.auth)
    .send(data)
    .expect(200);

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'fq-owner@example.com');
  org = await createOrgWithLocation(ctx, owner, 'FQ');
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  pub = `/v1/public/locations/${org.slug}`;
  // A full working day safely inside the rolling public booking window; the following day is off.
  day = addDays(localToday(Date.now(), tz), 3);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ ...LEGAL_TEXTS, onlineBookingEnabled: true, version: loc.body.version })
    .expect(200);
  for (const service of catalogue) {
    serviceIds.set(service, (await post('/services', service).expect(201)).body.id);
  }
  for (const name of team) {
    const id: string = (
      await post('/staff', { displayName: name, serviceIds: [...serviceIds.values()] }).expect(201)
    ).body.id;
    staffIds.set(name, id);
    await put(`/staff/${id}/working-hours`, {
      days: [
        {
          weekday: isoWeekday(day),
          intervals: [
            { start: '09:00', end: '12:00' },
            { start: '13:00', end: '18:00' },
          ],
        },
      ],
    });
  }
  await put(`/services/${serviceIds.get(cut)}/staff-prices`, {
    prices: [{ staffId: staffIds.get('Ola'), priceGrosze: 10500 }],
  });
  await put(`/services/${serviceIds.get(cut)}/staff-durations`, {
    durations: [{ staffId: staffIds.get('Ola'), durationMinutes: 60 }],
  });
});

const availability = (service: Service, date: string, staff?: Staff) =>
  ctx
    .http()
    .get(pub + '/availability')
    .query({
      serviceId: serviceIds.get(service),
      from: date,
      to: date,
      staffId: staff && staffIds.get(staff),
    });

const hold = (service: Service, start: string, staff?: Staff) =>
  ctx
    .http()
    .post(pub + '/holds')
    .send({ serviceId: serviceIds.get(service), start, staffId: staff && staffIds.get(staff) });

async function confirmWeb({ holdId, holdToken }: HoldResponse): Promise<BookingConfirmedResponse> {
  const path = `/v1/public/holds/${holdId}`;
  await ctx
    .http()
    .post(path + '/code')
    .send({ ...client, holdToken })
    .expect(202);
  const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
  expect(code).toBeDefined();
  return (
    await ctx
      .http()
      .post(path + '/confirm')
      .send({ holdToken, code })
      .expect(200)
  ).body;
}

for (const service of catalogue) {
  it.each(team)(
    `${service.name} with %s: first and last bookings, break, day off and double booking`,
    async (staff) => {
      const id = serviceIds.get(service)!;
      const staffId = staffIds.get(staff)!;
      const specialRate = service === cut && staff === 'Ola';
      const durationMinutes = specialRate ? 60 : service.durationMinutes;
      const priceGrosze = specialRate ? 10500 : service.priceGrosze;
      const occupied = durationMinutes + service.bufferMinutes;

      const salon: PublicLocationResponse = (await ctx.http().get(pub).expect(200)).body;
      expect(salon.services.map((s) => s.name).sort()).toEqual(catalogue.map((s) => s.name).sort());
      expect(
        salon.staff
          .filter((s) => s.serviceIds.includes(id))
          .map((s) => s.displayName)
          .sort(),
      ).toEqual([...team].sort());
      expect(salon.staff.find((s) => s.id === staffId)?.prices).toContainEqual({
        serviceId: id,
        durationMinutes,
        priceGrosze,
      });

      const slots: AvailabilityResponse = (await availability(service, day, staff).expect(200))
        .body;
      const starts: string[] = [];
      for (const [open, close] of [
        [540, 720],
        [780, 1080],
      ] as const) {
        for (let m = open; m + occupied <= close; m += 15) starts.push(at(m));
      }
      expect(slots.slots.map((s) => s.start)).toEqual(starts);
      expect((await availability(service, addDays(day, 1), staff).expect(200)).body.slots).toEqual(
        [],
      );
      for (const start of [at(720), at(540, addDays(day, 1))]) {
        expectError((await hold(service, start, staff).expect(409)).body, 'SLOT_TAKEN');
      }
      for (const minute of [540, 1080 - occupied]) {
        const start = at(minute);
        const booked = await confirmWeb((await hold(service, start, staff).expect(201)).body);
        expect(booked.appointment).toMatchObject({
          status: 'confirmed',
          start,
          end: at(minute + durationMinutes),
          service: { id, durationMinutes, priceGrosze },
          staff: { id: staffId },
        });
        const detail = await ctx
          .http()
          .get(`${base}/appointments/${booked.appointment.id}`)
          .set(owner.auth)
          .expect(200);
        expect(detail.body).toMatchObject({
          bufferMinutes: service.bufferMinutes,
          blockedUntil: at(minute + occupied),
          priceGrosze,
        });
      }
      expectError((await hold(service, at(540), staff).expect(409)).body, 'SLOT_TAKEN');
      const calendar: AppointmentResponse[] = (
        await ctx
          .http()
          .get(base + '/appointments')
          .set(owner.auth)
          .query({ from: day, to: day })
          .expect(200)
      ).body;
      expect(calendar.map((v) => v.start).sort()).toEqual([at(540), at(1080 - occupied)]);
    },
  );
}

it('two clients simultaneously choosing the same service and specialist get one booking', async () => {
  const requests = await Promise.all([hold(cut, at(540), 'Alex'), hold(cut, at(540), 'Alex')]);
  expect(requests.map((r) => r.status).sort()).toEqual([201, 409]);
  expectError(requests.find((r) => r.status === 409)!.body, 'SLOT_TAKEN');
  const winner = await confirmWeb(requests.find((r) => r.status === 201)!.body);
  const calendar = await ctx
    .http()
    .get(base + '/appointments')
    .set(owner.auth)
    .query({ from: day, to: day })
    .expect(200);
  expect(calendar.body).toEqual([
    expect.objectContaining({ id: winner.appointment.id, status: 'confirmed', start: at(540) }),
  ]);
});

it('any specialist books the remaining qualified person, even with an unqualified person free', async () => {
  await put(`/services/${serviceIds.get(combo)}/staff`, {
    staffIds: [staffIds.get('Kasia'), staffIds.get('Alex')],
  });
  expectError((await availability(combo, day, 'Ola').expect(400)).body, 'STAFF_SERVICE_MISMATCH');
  expectError((await hold(combo, at(540), 'Ola').expect(400)).body, 'STAFF_SERVICE_MISMATCH');
  await post('/appointments', {
    serviceId: serviceIds.get(combo),
    staffId: staffIds.get('Kasia'),
    start: at(540),
    customer: { name: 'Jan FQ', phone: '+48600111233' },
  }).expect(201);
  const slots: AvailabilityResponse = (await availability(combo, day).expect(200)).body;
  expect(slots.slots.find((s) => s.start === at(540))?.staffIds).toEqual([staffIds.get('Alex')]);
  const any = await confirmWeb((await hold(combo, at(540)).expect(201)).body);
  expect(any.appointment.staff.id).toBe(staffIds.get('Alex'));
  expectError((await hold(combo, at(540)).expect(409)).body, 'SLOT_TAKEN');
});

it('two consecutive services for one client, products at every visit, specialist calendar, day till and app-only cashback', async () => {
  const ola = await signUp(ctx, 'fq-ola@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: ola.userId,
      organizationId: org.orgId,
      role: 'staff',
      staffAccess: 'specialist',
      locations: { create: { locationId: org.locationId } },
    },
  });
  await ctx.prisma.staffMember.update({
    where: { id: staffIds.get('Ola')! },
    data: { userId: ola.userId },
  });
  const loyalty = `/v1/organizations/${org.orgId}/loyalty/program`;
  const program = await ctx.http().get(loyalty).set(owner.auth).expect(200);
  await ctx
    .http()
    .put(loyalty)
    .set(owner.auth)
    .send({
      ...program.body,
      enabled: true,
      mode: 'points',
      pointsPerUnit: 1,
      spendUnitGrosze: 100,
      minSpendGrosze: 0,
    })
    .expect(200);
  await ctx
    .http()
    .post('/v1/client/auth/code')
    .send({ email: client.email, locale: 'pl' })
    .expect(202);
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: client.email, code: codeFromEmail(ctx, client.email), clientType: 'mobile' })
    .expect(200);
  const auth = { Authorization: `Bearer ${session.body.token}` };
  const first: HoldResponse = (await hold(cut, at(540), 'Ola').expect(201)).body;
  const appBooking: BookingConfirmedResponse = (
    await ctx
      .http()
      .post(`/v1/client/holds/${first.holdId}/confirm`)
      .set(auth)
      .send({ ...client, holdToken: first.holdToken })
      .expect(200)
  ).body;
  // Ola cuts until 10:00 and cleans until 10:15. The next service starts exactly then.
  expectError((await hold(beard, at(600), 'Ola').expect(409)).body, 'SLOT_TAKEN');
  const webBooking = await confirmWeb((await hold(beard, at(615), 'Ola').expect(201)).body);
  const manual = (
    await post('/appointments', {
      serviceId: serviceIds.get(combo),
      staffId: staffIds.get('Kasia'),
      start: at(840),
      customer: { name: client.name, phone: client.phone, email: client.email },
    }).expect(201)
  ).body as AppointmentResponse;
  const bookings = [appBooking, webBooking];
  const ids = [...bookings.map((b) => b.appointment.id), manual.id];
  const calendar = async (headers: Record<string, string>): Promise<AppointmentResponse[]> =>
    (
      await ctx
        .http()
        .get(base + '/appointments')
        .query({ from: day, to: day })
        .set(headers)
        .expect(200)
    ).body;
  const own = await calendar(ola.auth);
  expect(own.map((v) => v.id)).toEqual(ids);
  // Kasia's visit is only to look at.
  expect(own[2]).toMatchObject({ customer: { phone: null, email: null }, priceGrosze: null });
  expect(own[0]!.blockedUntil).toBe(own[1]!.start);
  expect(own[0]!.customer!.id).toBe(own[1]!.customer!.id);
  expect((await calendar(owner.auth)).map((v) => v.id)).toEqual(ids);

  const product = (
    await post('/products', {
      name: 'Pomada FQ',
      priceGrosze: 2500,
      stockQuantity: 4,
      inSalonShop: true,
    }).expect(201)
  ).body;
  const reservations = new Map<string, string>();
  for (const [index, booking] of bookings.entries()) {
    const quantity = index + 1;
    const reserved = await ctx
      .http()
      .post(`/v1/public/appointments/${booking.manageToken}/products`)
      .send({ productId: product.id, quantity })
      .expect(200);
    const card = await ctx
      .http()
      .get(`${base}/appointments/${booking.appointment.id}/reservations`)
      .set(ola.auth)
      .expect(200);
    expect(card.body.reservations).toEqual([
      expect.objectContaining({
        id: reserved.body.reservations[0].id,
        productId: product.id,
        status: 'reserved',
        quantity,
        totalGrosze: quantity * 2500,
      }),
    ]);
    reservations.set(booking.appointment.id, card.body.reservations[0].id);
  }
  // Bring only these appointments into the past; check-in, sales and payments use the real API.
  const yesterday = addDays(localToday(Date.now(), tz), -1);
  const minutes = [540, 615, 840];
  for (const [i, id] of ids.entries()) {
    const path = `/appointments/${id}`;
    const detail: AppointmentResponse = (
      await ctx
        .http()
        .get(base + path)
        .set(owner.auth)
        .expect(200)
    ).body;
    const m = minutes[i]!;
    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        startAt: at(m, yesterday),
        endAt: at(m + detail.durationMinutes, yesterday),
        blockedUntil: at(m + detail.durationMinutes + detail.bufferMinutes, yesterday),
      },
    });
    const came = await post(path + '/status', {
      version: detail.version,
      status: 'completed',
    }).expect(200);
    const reservation = reservations.get(id);
    if (reservation) {
      const handed = await post(`${path}/reservations/${reservation}/hand-over`, {}).expect(200);
      expect(handed.body.reservations[0].status).toBe('handed');
    } else {
      await post(path + '/products', { productId: product.id, quantity: 1 }).expect(201);
    }
    await post(path + '/payment', {
      version: came.body.version,
      paid: true,
      method: 'cash',
    }).expect(200);
  }
  const till = await ctx
    .http()
    .get(base + '/reports/till-close')
    .set(owner.auth)
    .query({ date: localToday(Date.now(), tz) })
    .expect(200);
  const products = 4 * 2500;
  const total = 10500 + 6000 + 14000 + products;
  expect(till.body).toMatchObject({
    visitsProductsGrosze: products,
    visitsCashGrosze: total,
    expectedCashGrosze: total,
  });
  const earnings = await ctx.prisma.loyaltyTransaction.findMany({
    where: { type: 'earn' },
    select: { appointmentId: true, points: true },
  });
  expect(earnings).toEqual([{ appointmentId: ids[0], points: 650 }]);
  const wallet = await ctx.http().get('/v1/client/loyalty').set(auth).expect(200);
  expect(wallet.body.items).toEqual([expect.objectContaining({ balance: 6.5 })]);
});
