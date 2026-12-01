import { createHash } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  PASSWORD,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const outcomes = [
  'all',
  'partial',
  'decline',
  'plain',
  'client cancel',
  'salon cancel',
  'no show',
] as const;
type Outcome = (typeof outcomes)[number];
type Channel = 'mobile' | 'web' | 'salon';
// Each day includes a paid visit from all three booking channels.
const fixedChannels: Partial<Record<Outcome, Channel>> = {
  plain: 'salon',
  all: 'mobile',
  partial: 'web',
};
type Auth = { Authorization: string };
type Product = { id: string; priceGrosze: number; stockQuantity: number };
type Service = { id: string; priceGrosze: number };
type Line = { product: Product; quantity: number; id: string };
type Visit = {
  id: string;
  link: string;
  client: number;
  day: number;
  staffId: string;
  service: Service;
  channel: Channel;
  outcome: Outcome;
  lines: Line[];
  method: 'cash' | 'card';
};

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

function generator(seed: string) {
  let state = createHash('sha256').update(seed).digest().readUInt32LE();
  const below = (limit: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  function shuffle<T>(values: readonly T[]): T[] {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    return result;
  }
  return { below, shuffle };
}

async function api(
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  auth?: Auth,
  body?: object,
  status = 200,
) {
  const req = ctx.http()[method](path);
  if (auth) req.set(auth);
  if (body) req.send(body);
  const res = await req;
  // A manage link is a credential, including when a failing seed is pasted into a PR.
  const route = path.replace(/public\/appointments\/[^/]+/, 'public/appointments/:token');
  expect(res.status, `${method} ${route} ${JSON.stringify(res.body.error)}`).toBe(status);
  return res.body;
}

async function login(email: string): Promise<Auth> {
  const session = await api('post', '/v1/auth/login', undefined, { email, password: PASSWORD });
  return { Authorization: `Bearer ${session.accessToken}` };
}

async function setupSalon() {
  const owner = await signUp(ctx, 'ft-owner@example.com');
  const specialist = await signUp(ctx, 'ft-specialist@example.com');
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'FT Salon');
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const post = (path: string, data: object) => api('post', base + path, owner.auth, data, 201);
  const services: Service[] = [];
  for (const [name, durationMinutes, bufferMinutes, priceGrosze] of [
    ['Strzyżenie męskie', 45, 10, 9000],
    ['Strzyżenie brody', 25, 5, 5500],
    ['Włosy i broda', 60, 15, 13500],
    ['Modelowanie', 30, 0, 6500],
  ] as const) {
    services.push(await post('/services', { name, durationMinutes, bufferMinutes, priceGrosze }));
  }
  const staff: string[] = [];
  for (const displayName of ['Kasia', 'Marek', 'Ola']) {
    const member = await post('/staff', { displayName, serviceIds: services.map((s) => s.id) });
    await api('put', `${base}/staff/${member.id}/working-hours`, owner.auth, {
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '08:00', end: '20:00' }],
      })),
    });
    staff.push(member.id);
  }
  await ctx.prisma.membership.create({
    data: {
      userId: specialist.userId,
      organizationId: orgId,
      role: 'staff',
      staffAccess: 'specialist',
      locations: { create: [{ locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({
    where: { id: staff[0]! },
    data: { userId: specialist.userId },
  });
  const location = await api('get', base, owner.auth);
  await api('patch', base, owner.auth, {
    version: location.version,
    onlineBookingEnabled: true,
    ...LEGAL_TEXTS,
  });
  const program = `/v1/organizations/${orgId}/loyalty/program`;
  await api('put', program, owner.auth, {
    version: (await api('get', program, owner.auth)).version,
    enabled: true,
    mode: 'points',
    pointsPerUnit: 1,
    spendUnitGrosze: 100,
    stampsPerVisit: 1,
    minSpendGrosze: 0,
    pointsValidityDays: 365,
    maxDiscountPercent: 50,
    allowStacking: false,
    marketplaceEnabled: false,
  });
  const products: Product[] = [];
  for (const [name, priceGrosze] of [
    ['Pomada', 3200],
    ['Wosk', 4700],
    ['Szampon', 2800],
  ] as const) {
    products.push(
      await post('/products', { name, priceGrosze, stockQuantity: 250, inSalonShop: true }),
    );
  }
  return { owner, specialist, staff, services, products, base, slug, locationId, orgId };
}

type Salon = Awaited<ReturnType<typeof setupSalon>>;

async function book(
  salon: Salon,
  owner: Auth,
  client: number,
  channel: Channel,
  slot: { start: string; serviceId: string; staffId: string },
) {
  const contact = {
    name: `Client ${client}`,
    phone: `+48610${String(client).padStart(6, '0')}`,
    email: `ft-client-${client}@example.com`,
  };
  if (channel === 'salon') {
    const visit = await api(
      'post',
      salon.base + '/appointments',
      owner,
      { ...slot, customer: contact },
      201,
    );
    return { id: visit.id as string, link: '' };
  }
  const hold = await api(
    'post',
    `/v1/public/locations/${salon.slug}/holds`,
    undefined,
    { ...slot, channel: channel === 'mobile' ? 'app' : 'web' },
    201,
  );
  const details = { ...contact, holdToken: hold.holdToken, locale: 'pl', acceptTerms: true };
  const path = `/v1/public/holds/${hold.holdId}`;
  const mobile = channel === 'mobile';
  if (mobile) await api('post', '/v1/client/auth/code', undefined, { email: contact.email }, 202);
  else await api('post', path + '/code', undefined, details, 202);
  const code = ctx.mail.lastTo(contact.email)?.text.match(/\b(\d{6})\b/)?.[1];
  expect(code).toBeDefined();
  let confirmed;
  if (mobile) {
    const session = await api('post', '/v1/client/auth/verify', undefined, {
      email: contact.email,
      code,
      clientType: 'mobile',
    });
    confirmed = await api(
      'post',
      `/v1/client/holds/${hold.holdId}/confirm`,
      { Authorization: `Bearer ${session.token}` },
      details,
    );
  } else {
    confirmed = await api('post', path + '/confirm', undefined, {
      holdToken: hold.holdToken,
      code,
    });
  }
  return {
    id: confirmed.appointment.id as string,
    link: `/v1/public/appointments/${confirmed.manageToken}`,
  };
}

const at = (date: string, hour: number) =>
  new Date(zonedToInstant(date, hour * 60, tz)).toISOString();

async function reserve(link: string, product: Product, quantity: number): Promise<Line> {
  const result = await api('post', link + '/products', undefined, {
    productId: product.id,
    quantity,
  });
  const row = result.reservations.find((r: { productId: string }) => r.productId === product.id);
  expect(row).toMatchObject({ status: 'reserved', quantity, unitPriceGrosze: product.priceGrosze });
  return { product, quantity, id: row.id };
}

async function checkInventory(
  salon: Salon,
  owner: Auth,
  upcoming: Visit[],
  sold: Map<string, number>,
  label: string,
) {
  const stock = await api('get', salon.base + '/products', owner);
  const sales = await ctx.prisma.productSale.groupBy({
    by: ['productId'],
    where: { locationId: salon.locationId },
    _sum: { quantity: true },
  });
  for (const product of salon.products) {
    const units = sold.get(product.id) ?? 0;
    const remaining = stock.products.find((p: Product) => p.id === product.id)?.stockQuantity;
    const active = upcoming
      .flatMap((v) => v.lines)
      .filter((l) => l.product.id === product.id)
      .reduce((n, l) => n + l.quantity, 0);
    expect.soft(remaining, label + ' stock').toBeGreaterThanOrEqual(0);
    expect.soft(remaining, label + ' stock vs sales').toBe(product.stockQuantity - units);
    expect
      .soft(
        sales.find((s) => s.productId === product.id)?._sum.quantity ?? 0,
        label + ' units sold',
      )
      .toBe(units);
    expect
      .soft(
        stock.reserved.find((r: { productId: string }) => r.productId === product.id)?.quantity ??
          0,
        label + ' active reservations',
      )
      .toBe(active);
  }
}

async function checkVisits(
  salon: Salon,
  visits: Visit[],
  day: number,
  expectedEarn: Map<string, number>,
  label: string,
) {
  const booked = await ctx.prisma.appointment.findMany({
    where: { locationId: salon.locationId },
    orderBy: [{ staffId: 'asc' }, { startAt: 'asc' }],
    select: { id: true, staffId: true, startAt: true, blockedUntil: true, status: true },
  });
  expect.soft(booked.length, label + ' visit count').toBe(visits.length);
  const busyUntil = new Map<string, number>();
  for (const row of booked.filter((v) => v.status !== 'cancelled' && v.status !== 'expired')) {
    expect
      .soft(row.startAt.getTime(), label + ' staff overlap including buffer')
      .toBeGreaterThanOrEqual(busyUntil.get(row.staffId) ?? 0);
    busyUntil.set(row.staffId, row.blockedUntil.getTime());
  }
  const closed = visits.filter((v) => v.day <= day);
  const waiting = await ctx.prisma.productReservation.findMany({
    where: { appointmentId: { in: closed.map((v) => v.id) }, status: 'reserved' },
    select: { appointmentId: true },
  });
  // Inspect the stored rows too: the salon's stock view may filter out a cancelled visit.
  const waitingIds = new Set(waiting.map((r) => r.appointmentId));
  const affected = closed
    .filter((v) => waitingIds.has(v.id))
    .map((v) => `day ${v.day + 1} client ${v.client} ${v.outcome}`);
  expect.soft(affected, label + ' reserved on finished/cancelled visits').toEqual([]);
  const ledger = await ctx.prisma.loyaltyTransaction.findMany({
    where: { type: 'earn', account: { program: { organizationId: salon.orgId } } },
    select: { appointmentId: true, points: true },
  });
  expect.soft(ledger.length, label + ' earn entries').toBe(expectedEarn.size);
  expect
    .soft(
      Object.fromEntries(ledger.map((r) => [r.appointmentId, r.points])),
      label + ' app-only points',
    )
    .toEqual(Object.fromEntries(expectedEarn));
}

it('reconciles seven trading days for the client, specialist and salon', async () => {
  const today = localToday(Date.now(), tz);
  const seed = (process.env.CI ? today : process.env.QA_SEED) || today;
  const random = generator(seed);
  const clients = 40 + random.below(41);
  const visits: Visit[] = [];
  const sold = new Map<string, number>();
  const earned = new Map<string, number>();
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i + 2));
  let step = 'salon setup';
  process.stdout.write(`[FT] QA_SEED=${seed} clients=${clients}\n`);
  try {
    await resetState(ctx);
    ctx.app.get(RateLimiterService).enabled = false;
    const salon = await setupSalon();
    const services = random.shuffle(salon.services);
    const customers = random.shuffle(Array.from({ length: clients }, (_, i) => i + 1));
    const total = Math.max(clients, 7 * outcomes.length);
    async function bookDay(day: number, owner: Auth) {
      const date = week[day]!;
      const count = Math.floor(total / 7) + Number(day < total % 7);
      const cases = random.shuffle([
        ...outcomes,
        ...Array.from(
          { length: count - outcomes.length },
          () => outcomes[random.below(outcomes.length)]!,
        ),
      ]);
      const staff = random.shuffle(salon.staff);
      if (day === 0) {
        // The specialist personally settles at least one full pickup for every seed.
        const slot = cases.indexOf('all') % staff.length;
        const own = staff.indexOf(salon.staff[0]!);
        [staff[slot], staff[own]] = [staff[own]!, staff[slot]!];
      }
      for (const [i, outcome] of cases.entries()) {
        const client = customers[visits.length % clients]!;
        step = `day ${day + 1} book client ${client} (${outcome})`;
        const service = services[visits.length % services.length]!;
        const staffId = staff[i % staff.length]!;
        const channel = fixedChannels[outcome] ?? (random.below(2) ? 'web' : 'mobile');
        const start = at(date, 9 + Math.floor(i / 3) * 2);
        const booking = await book(salon, owner, client, channel, {
          start,
          staffId,
          serviceId: service.id,
        });
        const lines: Line[] = [];
        if (outcome !== 'plain') {
          const products = random
            .shuffle(salon.products)
            .slice(0, outcome === 'partial' ? 2 : 1 + random.below(2));
          for (const product of products)
            lines.push(await reserve(booking.link, product, 1 + random.below(3)));
        }
        visits.push({
          ...booking,
          staffId,
          service,
          day,
          client,
          lines,
          channel,
          outcome,
          method:
            outcome === 'partial' || outcome === 'all'
              ? 'cash'
              : outcome === 'plain' || random.below(2)
                ? 'card'
                : 'cash',
        });
      }
    }
    await bookDay(0, salon.owner.auth);
    // Advance only the application clock. HTTP, Prisma and Vitest timeouts use real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const [day, date] of week.entries()) {
      const label = `QA_SEED=${seed} day ${day + 1}`;
      const daily = visits.filter((v) => v.day === day);
      const url = (v: Visit) => `${salon.base}/appointments/${v.id}`;
      step = `day ${day + 1} morning`;
      vi.setSystemTime(new Date(at(date, 6)));
      const morning = await login(salon.owner.email);
      // Tomorrow's clients reserve stock while today's clients still have products waiting.
      if (day + 1 < week.length) await bookDay(day + 1, morning);
      step = `day ${day + 1} reschedule and retry the occupied slot`;
      const move = daily.find((v) => v.outcome === 'all')!;
      const moved = await api('post', move.link + '/reschedule', undefined, {
        start: at(date, 18),
        staffId: move.staffId,
      });
      expect(moved).toMatchObject({ id: move.id, time: '18:00' });
      const collision = await api(
        'post',
        `/v1/public/locations/${salon.slug}/holds`,
        undefined,
        {
          serviceId: move.service.id,
          staffId: move.staffId,
          start: at(date, 18),
        },
        409,
      );
      expect(collision.error.code).toBe('SLOT_TAKEN');
      for (const v of daily) {
        step = `day ${day + 1} morning client ${v.client} (${v.outcome})`;
        if (v.outcome === 'client cancel') {
          expect(await api('post', v.link + '/cancel', undefined, {})).toMatchObject({
            status: 'cancelled',
          });
        } else if (v.outcome === 'salon cancel') {
          const { version } = await api('get', url(v), morning);
          expect(
            await api('post', url(v) + '/cancel', morning, {
              version,
              reason: 'Salon closed this slot',
            }),
          ).toMatchObject({ status: 'cancelled' });
        }
      }
      step = `day ${day + 1} evening`;
      vi.setSystemTime(new Date(at(date, 20)));
      const owner = await login(salon.owner.email);
      const specialist = await login(salon.specialist.email);
      const payments = { cash: 0, card: 0 };
      for (const v of daily.filter(
        (v) => v.outcome !== 'client cancel' && v.outcome !== 'salon cancel',
      )) {
        step = `day ${day + 1} settle client ${v.client} (${v.outcome})`;
        const actor = v.staffId === salon.staff[0] ? specialist : owner;
        const { version } = await api('get', url(v), actor);
        const status = v.outcome === 'no show' ? 'no_show' : 'completed';
        const marked = await api('post', url(v) + '/status', actor, { version, status });
        expect(marked.status).toBe(status);
        if (status === 'no_show') continue;
        let amount = v.service.priceGrosze;
        for (const [i, line] of v.lines.entries()) {
          const hand = v.outcome === 'all' || (v.outcome === 'partial' && i === 0);
          const card = await api(
            'post',
            `${url(v)}/reservations/${line.id}/${hand ? 'hand-over' : 'cancel'}`,
            actor,
          );
          expect(card.reservations).toContainEqual(
            expect.objectContaining({ id: line.id, status: hand ? 'handed' : 'cancelled' }),
          );
          if (hand) {
            sold.set(line.product.id, (sold.get(line.product.id) ?? 0) + line.quantity);
            amount += line.quantity * line.product.priceGrosze;
          }
        }
        const paid = await api('post', url(v) + '/payment', owner, {
          version: marked.version,
          paid: true,
          method: v.method,
        });
        expect(paid).toMatchObject({ paymentMethod: v.method });
        payments[v.method] += amount;
        if (v.channel === 'mobile') earned.set(v.id, v.service.priceGrosze / 100);
      }

      step = `day ${day + 1} pickup without a new appointment`;
      // On days 2–7 the client returns for a product used yesterday and pays today.
      const prior =
        day === 0 ? move : visits.find((v) => v.day === day - 1 && v.outcome === 'partial')!;
      const till = salon.base + '/reports/till-close';
      const previousTill = `${till}?date=${week[prior.day]}`;
      const previousCash =
        day > 0 ? (await api('get', previousTill, owner)).expectedCashGrosze : undefined;
      const product = salon.products[random.below(salon.products.length)]!;
      await api('put', `${url(prior)}/used-products/${product.id}`, owner, { used: true });
      await api('post', prior.link + '/products/pickup', undefined, {
        productId: product.id,
        quantity: 1,
      });
      const pickup = await api('get', url(prior) + '/reservations', owner);
      const waiting = pickup.reservations.filter(
        (r: { status: string; productId: string }) =>
          r.status === 'reserved' && r.productId === product.id,
      );
      expect(waiting).toHaveLength(1);
      await api('post', `${url(prior)}/reservations/${waiting[0].id}/hand-over`, owner);
      sold.set(product.id, (sold.get(product.id) ?? 0) + 1);
      payments.cash += product.priceGrosze;
      if (day > 0) {
        const previous = await api('get', previousTill, owner);
        expect
          .soft(previous.expectedCashGrosze, label + ' pickup changed yesterday’s till')
          .toBe(previousCash);
      }

      step = `day ${day + 1} reconcile and close`;
      await ctx.app.get(ReservationsService).expireOverdue();
      await checkInventory(
        salon,
        owner,
        visits.filter((v) => v.day > day),
        sold,
        label,
      );
      await checkVisits(salon, visits, day, earned, label);
      await api('put', till, owner, { date, countedCashGrosze: payments.cash });
      const closed = await api('get', till + '?date=' + date, owner);
      expect.soft(closed.expectedCashGrosze, label + ' cash payments').toBe(payments.cash);
      expect
        .soft(
          closed.otherPayments.map((p: { method: string; totalGrosze: number }) => [
            p.method,
            p.totalGrosze,
          ]),
          label + ' card payments',
        )
        .toEqual([['card', payments.card]]);
      expect.soft(closed.close, label + ' till close').toMatchObject({
        countedCashGrosze: payments.cash,
        expectedCashGrosze: payments.cash,
        differenceGrosze: 0,
      });
    }
    expect(new Set(visits.map((v) => v.client)).size).toBe(clients);
    expect(new Set(visits.map((v) => v.service.id))).toEqual(
      new Set(salon.services.map((s) => s.id)),
    );
    expect(new Set(visits.map((v) => v.staffId))).toEqual(new Set(salon.staff));
  } catch (error) {
    throw new Error(`[FT] QA_SEED=${seed} step=${step}`, { cause: error });
  } finally {
    vi.useRealTimers();
  }
}, 120_000);
