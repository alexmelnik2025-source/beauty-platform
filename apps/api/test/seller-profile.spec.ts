import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { sellerProfileSchema } from '../src/shop/sellers.schemas';
import {
  createTestApp,
  createOrgWithLocation,
  LEGAL_TEXTS,
  LOCATION,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { submission, verifiedSeller } from './seller-fixture';

let ctx: TestContext;
let owner: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let sellerId: string;
let path: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  salon = await createOrgWithLocation(ctx, owner, 'Studio');
  const seller = await ctx.prisma.seller.create({
    data: {
      organizationId: salon.orgId,
      name: 'Shop',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  sellerId = seller.id;
  path = '/v1/organizations/' + salon.orgId + '/sellers/' + sellerId + '/profile';
});
const submit = (body: object, who = owner) => ctx.http().put(path).set(who.auth).send(body);

it('stores the owner and server time, audits consent, and keeps legal data out of shop lists', async () => {
  const read = async () =>
    sellerProfileSchema.parse((await ctx.http().get(path).set(owner.auth).expect(200)).body);
  expect(await read()).toMatchObject({
    seller: { status: 'draft' },
    profile: null,
    permittedCountries: [],
  });
  const input = {
    ...submission,
    registrationCountry: 'DE',
    vatId: 'DE123456789',
    returnAddress: '  Post 5  ',
  };
  const { body } = await submit(input).expect(200);
  expect(await read()).toEqual(body);
  expect(body).toMatchObject({
    seller: { status: 'pending', version: 2 },
    profile: {
      registrationCountry: 'DE',
      vatId: input.vatId,
      returnAddress: 'Post 5',
      returnCountry: 'PL',
      acceptedBy: owner.userId,
      agreementVersion: '1',
      acceptedAt: expect.any(String),
    },
    permittedCountries: [],
  });
  const log = await ctx.prisma.auditLog.findFirstOrThrow({ where: { entityId: sellerId } });
  expect(log).toMatchObject({
    actorUserId: owner.userId,
    metadata: { agreementVersion: '1', acceptedAt: body.profile.acceptedAt },
  });
  expect(JSON.stringify(log)).not.toContain(input.contactEmail);
  const list = await ctx
    .http()
    .get('/v1/organizations/' + salon.orgId + '/sellers')
    .set(owner.auth)
    .expect(200);
  expect(list.body).toEqual([body.seller]);
  await submit({ ...submission, legalName: 'Stale' }).expect(409);
  expect(await read()).toEqual(body);
});

it('shows permission for the salon country after verification even when registration is elsewhere', async () => {
  const admin = await signUp(ctx, 'admin@example.com', 'Platform Admin');
  await openPanel(ctx, admin);
  await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { country: 'DE' } });
  await submit(submission).expect(200);
  await ctx
    .http()
    .patch('/v1/admin/sellers/' + sellerId + '/status')
    .set(admin.auth)
    .send({ status: 'verified', version: 2 })
    .expect(200);
  const { body } = await ctx.http().get(path).set(owner.auth).expect(200);
  expect(body).toMatchObject({
    seller: { status: 'verified' },
    profile: { registrationCountry: 'PL' },
    permittedCountries: ['DE'],
  });
});

it.each([
  ['approval', 'seller_country'],
  ['profile edit', 'seller_profile'],
] as const)(
  'reads status, legal details and country grants from one revision during %s',
  async (action, table) => {
    const admin = await signUp(ctx, 'admin@example.com', 'Platform Admin');
    await openPanel(ctx, admin);
    const approve = () =>
      ctx
        .http()
        .patch('/v1/admin/sellers/' + sellerId + '/status')
        .set(admin.auth)
        .send({ status: 'verified', version: 2 });
    const read = () => ctx.http().get(path).set(owner.auth);
    await submit(submission).expect(200);
    if (action === 'profile edit') await approve().expect(200);
    const { body: before } = await read().expect(200);
    const changes = { vatId: 'PL 525-000-10-09', legalAddress: 'Nowa 4, Warszawa' };
    const { reading, writing, barrier } = await ctx.prisma.$transaction(async (tx) => {
      const waiting = (relation: string, count: number) =>
        vi.waitFor(async () => {
          expect(
            await tx.$queryRaw`SELECT 1 FROM pg_locks WHERE NOT granted AND relation = ${relation}::regclass`,
          ).toHaveLength(count);
        });
      // Pause the write at its audit entry, with the new revision still uncommitted.
      await tx.$executeRaw`LOCK TABLE audit_log IN SHARE MODE`;
      const writing = (
        action === 'approval' ? approve() : submit({ ...submission, ...changes, version: 3 })
      ).then((r) => r);
      await waiting('audit_log', 1);
      // Let the GET read the seller row now, but queue its related data behind the write.
      const barrier = ctx.prisma.$transaction(async (db) => {
        if (table === 'seller_profile')
          await db.$executeRaw`LOCK TABLE seller_profile IN ACCESS EXCLUSIVE MODE`;
        else await db.$executeRaw`LOCK TABLE seller_country IN ACCESS EXCLUSIVE MODE`;
      });
      await waiting(table, 1);
      const reading = read().then((res) => res);
      await waiting(table, 2);
      return { reading, writing, barrier };
    });
    const [written, snapshot] = await Promise.all([writing, reading, barrier]);
    expect(written.status).toBe(200);
    expect(snapshot.status).toBe(200);
    expect(snapshot.body).toEqual(before);
    expect((await read().expect(200)).body).toMatchObject(
      action === 'approval'
        ? { seller: { status: 'verified', version: 3 }, permittedCountries: ['PL'] }
        : { seller: { status: 'pending', version: 4 }, profile: changes },
    );
  },
);

it('requires complete details, current consent and platform-controlled verification and permissions', async () => {
  for (const invalid of [
    { returnAddress: ' ' },
    { legalName: '' },
    { contactEmail: 'bad' },
    { contactPhone: '------' },
    { registrationCountry: 'ZZ' },
    { returnCountry: 'XX' },
    { sellerType: 'unknown' },
    { acceptAgreement: false },
    { acceptAgreement: undefined },
    { status: 'verified' },
    { permittedCountries: ['PL'] },
    { acceptedBy: owner.userId },
    { acceptedAt: new Date() },
  ]) {
    await submit({ ...submission, ...invalid }).expect(400);
  }
  await submit({ ...submission, agreementVersion: 'old' }).expect(409);
  expect(await ctx.prisma.sellerProfile.count()).toBe(0);
  expect(await ctx.prisma.sellerCountry.count()).toBe(0);
  expect(await ctx.prisma.seller.findUnique({ where: { id: sellerId } })).toMatchObject({
    version: 1,
    status: 'draft',
  });
});

it('does not expose legal data or allow a shop manager to accept the agreement', async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  await ctx.prisma.membership.create({
    data: {
      organizationId: salon.orgId,
      userId: manager.userId,
      role: 'manager',
      locations: { create: { locationId: salon.locationId } },
    },
  });
  await ctx.http().get(path).set(manager.auth).expect(403);
  await submit(submission, manager).expect(403);
  await ctx.http().get(path).expect(401);
  expect(await ctx.prisma.sellerProfile.count()).toBe(0);
});

it('reserves contact edits for the active owner of the seller organization', async () => {
  await submit(submission).expect(200);
  const edit = { ...submission, version: 2, contactEmail: 'new@example.org' };
  const member = await signUp(ctx, 'team@example.org');
  const { body: otherLocation } = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(owner.auth)
    .send(LOCATION)
    .expect(201);
  const { id } = await ctx.prisma.membership.create({
    data: {
      organizationId: salon.orgId,
      userId: member.userId,
      role: 'manager',
      locations: { create: { locationId: otherLocation.id } },
    },
  });
  await submit(edit, member).expect(403);
  await ctx.prisma.membership.update({
    where: { id },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  for (const access of ['reception', 'specialist', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({
      where: { id },
      data: {
        role: 'staff',
        staffAccess: access,
        permissionOverrides: { manageShop: access === 'specialist_pro' },
      },
    });
    await submit(edit, member).expect(403);
  }
  await ctx.prisma.membership.delete({ where: { id } });
  await submit(edit, member).expect(404);
  const other = await createOrgWithLocation(ctx, owner, 'Elsewhere');
  await ctx
    .http()
    .put(path.replace(salon.orgId, other.orgId))
    .set(owner.auth)
    .send(edit)
    .expect(404);
  expect((await ctx.http().get(path).set(owner.auth).expect(200)).body).toMatchObject({
    seller: { version: 2 },
    profile: { contactEmail: submission.contactEmail },
  });
});

it('gates both Market paths and city search by status and separate country permission, leaving the salon shop open', async () => {
  const { locationId, slug } = salon;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { ...LEGAL_TEXTS, onlineBookingEnabled: true, marketVerified: true },
  });
  const base = '/v1/organizations/' + salon.orgId + '/locations/' + locationId;
  const { body: card } = await ctx
    .http()
    .post(base + '/shop/catalog')
    .set(owner.auth)
    .send({ name: 'Clay' })
    .expect(201);
  const { body: product } = await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({
      name: 'Clay',
      priceGrosze: 1000,
      catalogProductId: card.id,
      inSalonShop: true,
      inMarketplace: true,
    })
    .expect(201);
  const market = '/v1/public/shop/products';
  const check = async (visible: boolean) => {
    for (const suffix of ['', '?city=Warszawa']) {
      const { body } = await ctx
        .http()
        .get(market + suffix)
        .expect(200);
      expect(body.total).toBe(visible ? 1 : 0);
      expect(body.products).toHaveLength(visible ? 1 : 0);
    }
    await ctx
      .http()
      .get(market + '/' + card.id)
      .expect(visible ? 200 : 404);
    const shop = await ctx
      .http()
      .get('/v1/public/locations/' + slug + '/products')
      .expect(200);
    expect(shop.body.products).toMatchObject([{ id: product.id, inMarketplace: visible }]);
  };
  const verify = () =>
    ctx.prisma.seller.update({ where: { id: sellerId }, data: { status: 'verified' } });
  await check(false);
  await submit(submission).expect(200);
  await ctx.prisma.sellerCountry.create({ data: { sellerId, countryCode: 'DE' } });
  await verify();
  await check(false);
  await ctx.prisma.sellerCountry.create({ data: { sellerId, countryCode: 'PL' } });
  await check(true);
  const contacts = {
    contactEmail: 'contact@example.org',
    contactPhone: '+48555123456',
    returnAddress: 'Updated address',
    returnCountry: 'DE',
  };
  const { body: edited } = await submit({
    ...submission,
    ...contacts,
    version: 2,
    legalName: '  ' + submission.legalName + '  ',
  }).expect(200);
  expect(edited).toMatchObject({
    seller: { status: 'verified', version: 3 },
    profile: { ...contacts, legalName: submission.legalName },
    permittedCountries: ['DE', 'PL'],
  });
  await check(true);
  await submit({ ...submission, version: 2, legalName: 'Stale' }).expect(409);
  await check(true);
  const { body: changed } = await submit({
    ...submission,
    ...contacts,
    version: 3,
    legalName: 'New Studio',
  }).expect(200);
  expect(changed.seller).toMatchObject({ status: 'pending', version: 4 });
  await check(false);
  await verify();
  await check(true);
  await ctx.prisma.seller.update({ where: { id: sellerId }, data: { status: 'blocked' } });
  await submit({ ...submission, version: 4 }).expect(403);
  await check(false);
  await verifiedSeller(ctx, locationId, owner.userId);
  await check(false);
});
