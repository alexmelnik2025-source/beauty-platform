import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin } from './market-fixture';

const contact = { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' };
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

async function salon(name: string) {
  const owner = await signUp(ctx, `${name.toLowerCase()}@example.com`);
  const { orgId } = await createOrgWithLocation(ctx, owner, name);
  const base = `/v1/organizations/${orgId}`;
  const { body } = await ctx
    .http()
    .post(`${base}/customers`)
    .set(owner.auth)
    .send(contact)
    .expect(201);
  const customerId: string = body.id;
  const url = `${base}/customers/${customerId}`;
  return {
    customerId,
    download: () => ctx.http().get(`${url}/export`).set(owner.auth),
    erase: () =>
      ctx
        .http()
        .post(`${url}/anonymize`)
        .set(owner.auth)
        .send({ version: body.version })
        .expect(200),
    history: () => ctx.http().get(`${base}/audit-log`).set(owner.auth).expect(200),
    audit: () =>
      ctx.prisma.auditLog.findMany({ where: { organizationId: orgId, entityId: customerId } }),
  };
}

it('erases consent IP addresses only for the selected card, keeping the decisions and dates', async () => {
  const first = await salon('First');
  const second = await salon('Second');
  const terms = { type: 'booking_terms' as const, version: 'v1', granted: true, ip: '192.0.2.1' };
  const marketing = {
    type: 'marketing' as const,
    version: 'v2',
    granted: false,
    ip: '2001:db8::1',
  };
  await ctx.prisma.consentRecord.createMany({
    data: [
      { customerId: first.customerId, ...terms },
      { customerId: first.customerId, ...marketing },
      { customerId: second.customerId, ...terms },
    ],
  });
  const consents = () => ctx.prisma.consentRecord.findMany({ orderBy: { id: 'asc' } });
  const original = await consents();
  const auth = await clientLogin(ctx, contact.email);
  const myData = () => ctx.http().get('/v1/client/export').set(auth).expect(200);
  expect((await myData()).body.salons).toContainEqual(
    expect.objectContaining({
      company: 'First',
      consents: expect.arrayContaining([
        expect.objectContaining(terms),
        expect.objectContaining(marketing),
      ]),
    }),
  );

  await first.erase();
  expect((await myData()).body.salons).toMatchObject([{ company: 'Second', consents: [terms] }]);
  expect(await consents()).toEqual(
    original.map((row) => (row.customerId === first.customerId ? { ...row, ip: null } : row)),
  );
});

it('records export and erasure without copying contact details into the audit trail', async () => {
  const card = await salon('First');
  const before = await card.download().expect(200);
  expect(before.body.client).toMatchObject(contact);
  expect(before.headers['cache-control']).toBe('private, no-store');
  const beforeAudit = await card.audit();
  expect(beforeAudit.map((row) => row.action)).toContain('customer.exported');
  const history = await card.history();
  await card.erase();
  const afterAudit = await card.audit();
  expect(afterAudit.map((row) => row.action)).toContain('customer.anonymized');
  const after = await card.download().expect(409);
  expect(after.body.error.code).toBe('CUSTOMER_ANONYMIZED');
  expect(after.body).not.toHaveProperty('client');
  expect(after.body).not.toHaveProperty('visits');
  for (const text of [
    history.text,
    JSON.stringify([beforeAudit, afterAudit]),
    (await card.history()).text,
    after.text,
  ]) {
    expect(text).not.toContain(contact.phone);
    expect(text).not.toContain(contact.email);
  }
});
