import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { SearchAlertsService } from '../src/client/search-alerts.service';
import { hashToken } from '../src/common/crypto';
import { WaitlistStatus } from '../src/generated/prisma/enums';
import { addDays, zonedToInstant } from '../src/scheduling/time';
import { WaitlistRetentionService } from '../src/waitlist/waitlist-retention.service';
import { WaitlistService } from '../src/waitlist/waitlist.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon } from './search-fixture';

const day = '2027-04-04';
const ago = (days: number) => new Date(addDays(day, -days));
const night = zonedToInstant(day, 3 * 60, 'Europe/Warsaw');
const contact = { name: 'Iga Test', email: 'iga@example.com', phone: '+48600000011' };
let ctx: TestContext;
let retention: WaitlistRetentionService;
let locationId: string;
let serviceId: string;

beforeAll(async () => {
  ctx = await createTestApp();
  retention = ctx.app.get(WaitlistRetentionService);
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(async () => {
  await resetState(ctx);
  await ctx.prisma.searchAlertStat.deleteMany();
  const salon = await makeSalon(ctx, {
    name: 'Salon Test',
    services: { Cut: { price: 8000 } },
    staff: [],
  });
  locationId = salon.locationId;
  serviceId = salon.services.Cut!;
});

function entry(daysAgo: number) {
  return {
    ...contact,
    locationId,
    serviceId,
    date: ago(daysAgo),
    createdAt: ago(120),
    tokenHash: hashToken(randomUUID()),
  };
}

it('keeps contacts through day 89 and anonymizes on night 90 after the requested day, preserving the result', async () => {
  const due = await ctx.prisma.waitlistEntry.create({
    data: {
      ...entry(90),
      status: 'booked',
      offerAppointmentId: randomUUID(),
      tokenHash: hashToken('entry'),
      offerTokenHash: hashToken('offer'),
      notifiedAt: ago(91),
    },
  });
  const recent = await ctx.prisma.waitlistEntry.create({ data: entry(89) });
  const read = (id: string) => ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id } });

  expect(await retention.run(night)).toBe(1);
  expect(await read(recent.id)).toEqual(recent);
  expect(await read(due.id)).toEqual({
    ...due,
    anonymizedAt: new Date(night),
    name: '—',
    email: 'anonymized@invalid',
    phone: null,
    tokenHash: expect.not.stringMatching(due.tokenHash),
    offerTokenHash: null,
    offerAppointmentId: null,
  });
  const list = ctx.app.get(WaitlistService);
  await expect(list.get('entry')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(list.getOffer('offer')).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('runs at night in the salon time zone and skips old queued mail', async () => {
  const timezone = 'America/New_York';
  await ctx.prisma.location.update({ where: { id: locationId }, data: { timezone } });
  const { id } = await ctx.prisma.waitlistEntry.create({ data: entry(91) });
  await ctx.prisma.notificationOutbox.create({
    data: { type: 'waitlist_joined', payload: { entryId: id }, dedupeKey: id },
  });
  expect(await retention.run(night)).toBe(0);
  expect(await retention.run(zonedToInstant(day, 3 * 60, timezone))).toBe(1);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.sent).toEqual([]);
  expect(
    await ctx.prisma.notificationOutbox.findUnique({ where: { dedupeKey: id } }),
  ).toMatchObject({ status: 'skipped' });
});

it('processes several batches once across workers, logging counts without contacts', async () => {
  const statuses = Object.values(WaitlistStatus);
  const rows = Array.from({ length: 1001 }, (_, i) => ({
    ...entry(91),
    status: statuses[i % statuses.length]!,
    offerResult: 'missed' as const,
  }));
  await ctx.prisma.waitlistEntry.createMany({ data: rows });
  const logger = vi.spyOn(Logger.prototype, 'log');
  const [a, b] = await Promise.all([retention.run(night), retention.run(night)]);
  expect(a + b).toBe(rows.length);
  expect(await retention.run(night + 60_000)).toBe(0);
  expect(logger.mock.calls.map(([message]) => message).sort()).toEqual(
    [a, b]
      .filter(Boolean)
      .map((count) => `Anonymized ${count} waiting list entries`)
      .sort(),
  );
  expect(
    await ctx.prisma.waitlistEntry.count({
      where: { name: '—', email: 'anonymized@invalid', phone: null, offerResult: 'missed' },
    }),
  ).toBe(rows.length);
});

function alert(personId: string, daysAgo: number) {
  return {
    personId,
    conditions: { q: contact.phone },
    date: ago(daysAgo),
    createdAt: ago(120),
    status: 'notified' as const,
    notifiedAt: ago(daysAgo),
    expiresAt: ago(-1),
  };
}

it('retains anonymous search results by requested date, even if the expiry is late', async () => {
  const person = await ctx.prisma.person.create({ data: { email: contact.email } });
  const due = await ctx.prisma.searchAlert.create({ data: alert(person.id, 90) });
  const recent = await ctx.prisma.searchAlert.create({ data: alert(person.id, 89) });
  expect(await retention.run(night)).toBe(1);
  expect(await ctx.prisma.searchAlert.findMany({ where: { personId: person.id } })).toEqual([
    recent,
  ]);
  expect(await ctx.prisma.person.findUnique({ where: { id: person.id } })).toEqual(person);
  expect(await ctx.prisma.searchAlertStat.findMany()).toEqual([
    { date: due.date, status: 'notified', locale: 'pl', notified: true, count: 1 },
  ]);
});

it('keeps the existing earlier expiry and counts each result once when it races the nightly job', async () => {
  const { id } = await ctx.prisma.person.create({ data: { email: contact.email } });
  const alerts = ctx.app.get(SearchAlertsService);
  const old = { ...alert(id, 91), expiresAt: ago(90) };
  await ctx.prisma.searchAlert.createMany({
    data: [
      ...Array.from({ length: 225 }, () => old),
      { ...alert(id, 3), status: 'cancelled', expiresAt: ago(2) },
    ],
  });
  await Promise.all([alerts.sweep(night), retention.run(night)]);
  await alerts.sweep(night);
  expect(await retention.run(night)).toBe(0);
  expect(await ctx.prisma.searchAlert.count()).toBe(0);
  expect(await ctx.prisma.searchAlertStat.findMany({ orderBy: { date: 'asc' } })).toEqual([
    { date: ago(91), status: 'notified', locale: 'pl', notified: true, count: 225 },
    { date: ago(3), status: 'cancelled', locale: 'pl', notified: true, count: 1 },
  ]);
});

it('does not reissue a link if the job anonymizes an entry between the outbox read and write', async () => {
  const stale = await ctx.prisma.waitlistEntry.create({
    data: entry(90),
    include: { location: true, service: true, staff: true },
  });
  await ctx.prisma.notificationOutbox.create({
    data: { type: 'waitlist_joined', payload: { entryId: stale.id }, dedupeKey: stale.id },
  });
  await retention.run(night);
  const erased = await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id: stale.id } });
  vi.spyOn(ctx.prisma.waitlistEntry, 'findUnique').mockResolvedValueOnce(stale);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.sent).toEqual([]);
  expect(await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id: stale.id } })).toEqual(
    erased,
  );
});
