import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BOOKING_TERMS_TEMPLATE_PL,
  PRIVACY_POLICY_TEMPLATE_PL,
} from '../src/organizations/legal-templates';
import { changeDeadlinePl } from '../src/organizations/legal-texts';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

/** Launch task L1: the salon's booking terms and privacy policy. */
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

async function salon() {
  const owner = await signUp(ctx, 'owner@example.com');
  const ids = await createOrgWithLocation(ctx, owner, 'GESTALT');
  const base = `/v1/organizations/${ids.orgId}/locations/${ids.locationId}`;
  return { owner, ...ids, base };
}

async function version(base: string, auth: Record<string, string>): Promise<number> {
  const res = await ctx.http().get(base).set(auth).expect(200);
  return res.body.version;
}

describe('legal texts of a salon', () => {
  it('the templates in the code are the ones in docs/legal', () => {
    const docs = resolve(__dirname, '../../../docs/legal');
    expect(BOOKING_TERMS_TEMPLATE_PL).toBe(
      readFileSync(resolve(docs, 'regulamin-rezerwacji.pl.md'), 'utf8'),
    );
    expect(PRIVACY_POLICY_TEMPLATE_PL).toBe(
      readFileSync(resolve(docs, 'polityka-prywatnosci.pl.md'), 'utf8'),
    );
  });

  it('online booking cannot be switched on without both texts', async () => {
    const { owner, base } = await salon();

    const without = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true })
      .expect(422);
    expectError(without.body, 'LEGAL_TEXTS_REQUIRED');

    const onlyTerms = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true, bookingTerms: LEGAL_TEXTS.bookingTerms })
      .expect(422);
    expectError(onlyTerms.body, 'LEGAL_TEXTS_REQUIRED');

    // Nothing was saved by the refused requests.
    const unchanged = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(unchanged.body).toMatchObject({
      version: 1,
      onlineBookingEnabled: false,
      bookingTerms: null,
      privacyPolicy: null,
    });

    const ok = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    expect(ok.body).toMatchObject({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
  });

  it('texts can be written first and booking switched on later', async () => {
    const { owner, base } = await salon();
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, ...LEGAL_TEXTS })
      .expect(200);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 2, onlineBookingEnabled: true })
      .expect(200);
  });

  it('a text cannot be removed while booking is on, but can after switching it off', async () => {
    const { owner, base } = await salon();
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);

    const emptied = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 2, privacyPolicy: '   ' })
      .expect(422);
    expectError(emptied.body, 'LEGAL_TEXTS_REQUIRED');

    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 2, onlineBookingEnabled: false, privacyPolicy: '' })
      .expect(200)
      .expect((res) => expect(res.body.privacyPolicy).toBeNull());
  });

  it('a new location cannot start with online booking on without the texts', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const org = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: 'GESTALT' })
      .expect(201);
    const refused = await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, onlineBookingEnabled: true })
      .expect(422);
    expectError(refused.body, 'LEGAL_TEXTS_REQUIRED');
    expect(await ctx.prisma.location.count()).toBe(0);

    await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(201);
  });

  it('a salon that already took bookings before the texts keeps working', async () => {
    const { owner, locationId, base } = await salon();
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { onlineBookingEnabled: true },
    });
    // The settings form always sends the switch: saving other fields still works.
    const current = await version(base, owner.auth);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: current, onlineBookingEnabled: true, city: 'Kraków' })
      .expect(200);
  });

  it('templates come with the salon details filled in, for the owner and its manager only', async () => {
    const { owner, orgId, locationId, slug, base } = await salon();
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}`)
      .set(owner.auth)
      .send({ nip: '5250000000' });
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, phone: '+48123456789', email: 'salon@example.com' })
      .expect(200);

    const res = await ctx.http().get(`${base}/legal-templates`).set(owner.auth).expect(200);
    const { bookingTerms, privacyPolicy, missing } = res.body;
    expect(bookingTerms).toContain('# Regulamin rezerwacji online — GESTALT Centrum');
    expect(bookingTerms).toContain('ul. Puławska 1, 02-515 Warszawa');
    expect(bookingTerms).toContain('NIP 5250000000');
    expect(bookingTerms).toContain('telefon +48123456789, e-mail salon@example.com');
    // Default change deadline: 120 minutes = 2 hours.
    expect(bookingTerms).toContain('najpóźniej 2 godziny przed wizytą');
    expect(bookingTerms).toContain(`/pl/b/${slug}/privacy`);
    expect(privacyPolicy).toContain('Administratorem danych jest GESTALT,');
    // Only the company's address is still unknown; a sole trader has no KRS.
    expect(missing).toEqual(['{ADRES_FIRMY}']);
    expect(`${bookingTerms}${privacyPolicy}`).not.toContain('KRS');
    // Nothing was saved.
    expect(
      await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    ).toMatchObject({ bookingTerms: null, privacyPolicy: null });

    const staff = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: staff.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.http().get(`${base}/legal-templates`).set(staff.auth).expect(403);

    const stranger = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx
      .http()
      .get(`/v1/organizations/${other.orgId}/locations/${locationId}/legal-templates`)
      .set(stranger.auth)
      .expect(404);
  });

  it('clients read the texts on the public salon page, only while booking is on', async () => {
    const { owner, slug, base } = await salon();
    await ctx.http().get(`/v1/public/locations/${slug}/legal`).expect(404);

    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
    const res = await ctx.http().get(`/v1/public/locations/${slug}/legal`).expect(200);
    expect(res.body).toEqual({
      name: 'GESTALT Centrum',
      timezone: 'Europe/Warsaw',
      ...LEGAL_TEXTS,
      updatedAt: expect.any(String),
    });
  });

  async function completeCompany(orgId: string, auth: Record<string, string>) {
    return ctx
      .http()
      .patch(`/v1/organizations/${orgId}`)
      .set(auth)
      .send({ nip: '525-000-00-00', address: 'ul. Firmowa 5, 00-001 Warszawa' })
      .expect(200);
  }

  it('complete company details are enough: clients read the base texts, which follow the rules', async () => {
    const { owner, orgId, slug, base } = await salon();
    const get = async () => (await ctx.http().get(base).set(owner.auth).expect(200)).body;
    const patch = async (body: object) => {
      const { version } = await get();
      return ctx
        .http()
        .patch(base)
        .set(owner.auth)
        .send({ version, ...body });
    };
    const texts = async () =>
      (await ctx.http().get(`/v1/public/locations/${slug}/legal`).expect(200)).body;
    await patch({ phone: '+48123456789' });
    expect((await get()).legalReady).toBe(false);
    expect((await patch({ onlineBookingEnabled: true })).status).toBe(422);

    const company = await completeCompany(orgId, owner.auth);
    expect(company.body).toMatchObject({
      address: 'ul. Firmowa 5, 00-001 Warszawa',
      registryNumber: null,
    });
    const on = await patch({ onlineBookingEnabled: true });
    expect(on.status).toBe(200);
    // The saved texts stay empty: the salon has not written its own.
    expect(on.body).toMatchObject({ legalReady: true, bookingTerms: null, privacyPolicy: null });

    let read = await texts();
    expect(read.bookingTerms).toContain('najpóźniej 2 godziny przed wizytą');
    expect(`${read.bookingTerms}${read.privacyPolicy}`).not.toMatch(/\{[A-Z_]+\}|Szablon/);
    expect((await patch({ clientCancelDeadlineMinutes: 1440 })).status).toBe(200);
    read = await texts();
    expect(read.bookingTerms).toContain('najpóźniej 1 dzień przed wizytą');

    // Its own text wins and is never changed; emptying it brings the base text back.
    expect((await patch({ bookingTerms: '# Nasze zasady' })).status).toBe(200);
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}`)
      .set(owner.auth)
      .send({ registryNumber: '0000000001' })
      .expect(200);
    read = await texts();
    expect(read.bookingTerms).toBe('# Nasze zasady');
    expect(read.privacyPolicy).toContain('KRS 0000000001');
    expect((await patch({ bookingTerms: '' })).status).toBe(200);
    expect((await texts()).bookingTerms).toContain('# Regulamin rezerwacji online');

    // While clients read a base text, the only contact in it cannot be taken away.
    const refused = await patch({ phone: null });
    expect(refused.status).toBe(422);
    expectError(refused.body, 'LEGAL_TEXTS_REQUIRED');
    expect((await patch({ phone: null, email: 'salon@example.com' })).status).toBe(200);
    expect((await texts()).bookingTerms).toContain('Kontakt: e-mail salon@example.com.');
    // With booking off nobody reads them, so it can.
    expect((await patch({ onlineBookingEnabled: false, email: null })).status).toBe(200);
    expect((await get()).legalReady).toBe(false);
  });

  it('a new location with complete company details can start with online booking on', async () => {
    const owner = await signUp(ctx, 'owner@example.com');
    const org = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: 'GESTALT', nip: '5250000000', address: 'ul. Firmowa 5, 00-001 Warszawa' })
      .expect(201);
    const created = await ctx
      .http()
      .post(`/v1/organizations/${org.body.id}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, phone: '+48123456789', onlineBookingEnabled: true })
      .expect(201);
    expect(created.body).toMatchObject({ legalReady: true, bookingTerms: null });
  });

  it('a salon outside Poland still writes its own texts', async () => {
    const { owner, orgId, locationId, base } = await salon();
    await completeCompany(orgId, owner.auth);
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { country: 'DE', phone: '+4912345678' },
    });
    const res = await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: 1, onlineBookingEnabled: true })
      .expect(422);
    expectError(res.body, 'LEGAL_TEXTS_REQUIRED');
  });

  it('company details are hidden from people without access to settings', async () => {
    const { owner, orgId, locationId } = await salon();
    await completeCompany(orgId, owner.auth);
    const staff = await signUp(ctx, 'staff@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: staff.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    const res = await ctx.http().get(`/v1/organizations/${orgId}`).set(staff.auth).expect(200);
    expect(res.body).toMatchObject({ nip: null, address: null, registryNumber: null });
    await ctx
      .http()
      .patch(`/v1/organizations/${orgId}`)
      .set(staff.auth)
      .send({ address: 'X' })
      .expect(403);
  });

  it('writes the change deadline in correct Polish', () => {
    expect([0, 1, 60, 90, 120, 300, 1440, 2880].map(changeDeadlinePl)).toEqual([
      'do rozpoczęcia wizyty',
      'najpóźniej 1 minutę przed wizytą',
      'najpóźniej 1 godzinę przed wizytą',
      'najpóźniej 90 minut przed wizytą',
      'najpóźniej 2 godziny przed wizytą',
      'najpóźniej 5 godzin przed wizytą',
      'najpóźniej 1 dzień przed wizytą',
      'najpóźniej 2 dni przed wizytą',
    ]);
  });
});
