import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AuditService } from '../src/common/audit.service';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J067: a client card edited, erased and booked again at the same moment or halfway. */

let ctx: TestContext;
let salon: Salon;
let customers: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  customers = `/v1/organizations/${salon.orgId}/customers`;
});

/** A client with one visit in the past, a note and an e-mail in the queue. */
async function client() {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), 10), CLIENT_CARD);
  const endAt = new Date(at(dayAhead(-1), 10, 30));
  const visit = await ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(at(dayAhead(-1), 10)),
      endAt,
      blockedUntil: endAt,
      status: 'completed',
    },
  });
  return ctx.prisma.customer.update({
    where: { id: visit.customerId! },
    data: { note: 'Alergia', tags: ['vip'] },
  });
}

const CLIENT_CARD = { name: CLIENT.name, phone: '+48600100200', email: CLIENT.email };

const erase = (id: string, version: number) =>
  ctx.http().post(`${customers}/${id}/anonymize`).set(salon.owner.auth).send({ version });

const edit = (id: string, body: object) =>
  ctx.http().patch(`${customers}/${id}`).set(salon.owner.auth).send(body);

const card = (id: string) => ctx.prisma.customer.findUniqueOrThrow({ where: { id } });

it('an edit and an erasure at once never bring erased data back', async () => {
  const { id, version } = await client();
  const [edited, erased] = await Promise.all([
    edit(id, { version, name: 'Anna Nowa', note: 'Nowa notatka' }),
    erase(id, version),
  ]);
  expect([edited.status, erased.status].filter((s) => s === 200)).toHaveLength(1);
  const after = await card(id);
  if (erased.status === 200) {
    expect(after).toMatchObject({ email: null, note: null, tags: [] });
    expect(after.anonymizedAt).not.toBeNull();
    expect(JSON.stringify(after)).not.toMatch(/Anna|Nowa|600100200/);
  } else {
    expect(after).toMatchObject({ name: 'Anna Nowa', note: 'Nowa notatka', anonymizedAt: null });
  }
});

it('an erasure that fails at its last step erases nothing and can be repeated', async () => {
  const { id, version } = await client();
  const before = {
    card: await card(id),
    queue: await ctx.prisma.notificationOutbox.findMany({ orderBy: { id: 'asc' } }),
  };
  const audit = vi
    .spyOn(ctx.app.get(AuditService), 'record')
    .mockRejectedValueOnce(new Error('connection lost'));
  try {
    await erase(id, version).expect(500);
    expect(audit).toHaveBeenCalledTimes(1);
  } finally {
    audit.mockRestore();
  }
  expect({
    card: await card(id),
    queue: await ctx.prisma.notificationOutbox.findMany({ orderBy: { id: 'asc' } }),
  }).toEqual(before);
  await erase(id, version).expect(200);
});

it('the same person booking online after an erasure gets a new, empty card', async () => {
  const old = await client();
  await erase(old.id, old.version).expect(200);
  const { appointmentId } = await bookOnline(ctx, salon, at(dayAhead(4), 10));
  const visit = await ctx.prisma.appointment.findUniqueOrThrow({
    where: { id: appointmentId },
    include: { customer: true },
  });
  expect(visit.customerId).not.toBe(old.id);
  expect(visit.customer).toMatchObject({ email: CLIENT.email, note: null, tags: [] });
  expect((await card(old.id)).email).toBeNull();
  expect(await ctx.prisma.appointment.count({ where: { customerId: visit.customerId } })).toBe(1);
});
