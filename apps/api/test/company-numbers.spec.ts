import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../src/common/openapi';
import { checkRegisterNumber, checkTaxNumber } from '../src/common/company-numbers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

/** Owner 01.01.2027: the company numbers follow the country the company is registered in. */
describe('shape of the numbers', () => {
  it.each([
    ['PL', '525-000-00 00', { value: '5250000000' }],
    ['PL', '', { problem: 'nip' }],
    ['PL', 'PL5250000000', { problem: 'nip' }],
    ['DE', 'de 123.456-789', { value: 'DE123456789' }],
    ['DE', '123456789', { value: 'DE123456789' }],
    ['DE', 'PL5250000000', { problem: 'vat' }],
    ['DE', 'DE1', { problem: 'vat' }],
    ['DE', 'DE1234567890123', { problem: 'vat' }],
    ['DE', 'DE12/34', { problem: 'vat' }],
    ['DE', '  ', { value: null }],
    ['GR', '123456789', { value: 'EL123456789' }],
    ['GR', 'el123456789', { value: 'EL123456789' }],
    ['GR', 'GR123456789', { value: 'EL123456789' }],
    ['IT', 'EL123456789', { problem: 'vat' }],
    ['AT', 'U12345678', { value: 'ATU12345678' }],
    ['ES', 'B12345678', { value: 'ESB12345678' }],
    ['NL', '123456789B01', { value: 'NL123456789B01' }],
    ['US', '123456789', { value: '12-3456789' }],
    ['US', '12-3456789', { value: '12-3456789' }],
    ['US', '123-45-6789', { problem: 'ssn' }],
    ['US', '123 45 6789', { problem: 'ssn' }],
    ['US', '123\u201345\u20136789', { problem: 'ssn' }],
    ['US', '12345678', { problem: 'ein' }],
    ['US', '', { value: null }],
  ])('tax number of %s: "%s"', (country, text, expected) => {
    expect(checkTaxNumber(country, text)).toEqual(expected);
  });

  it.each([
    ['PL', '0000 123456', { value: '0000123456' }],
    ['PL', '', { value: null }],
    ['PL', 'HRB 1', { problem: 'krs' }],
    ['DE', ' HRB 12345 B ', { value: 'HRB 12345 B' }],
    ['DE', 'x'.repeat(31), { problem: 'register' }],
    ['US', 'anything', { value: null }],
  ])('register number of %s: "%s"', (country, text, expected) => {
    expect(checkRegisterNumber(country, text)).toEqual(expected);
  });
});

describe('company numbers in the API', () => {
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

  async function company() {
    const owner = await signUp(ctx, 'owner@example.com');
    const ids = await createOrgWithLocation(ctx, owner, 'GESTALT');
    const url = `/v1/organizations/${ids.orgId}`;
    const save = (body: object) => ctx.http().patch(url).set(owner.auth).send(body);
    return { owner, ...ids, url, save, salon: `${url}/locations/${ids.locationId}` };
  }

  it('are checked by the country, also by the one sent together with them', async () => {
    const { save } = await company();
    const refused = await save({ nip: 'DE123456789' }).expect(400);
    expectError(refused.body, 'VALIDATION_ERROR');
    expect(refused.body.error.details).toEqual([{ path: 'nip', message: 'must be 10 digits' }]);

    const german = await save({
      country: 'DE',
      nip: '123 456 789',
      registryNumber: 'HRB 12345 B',
    }).expect(200);
    expect(german.body).toMatchObject({
      country: 'DE',
      nip: 'DE123456789',
      registryNumber: 'HRB 12345 B',
    });
    const cleared = await save({ nip: '', registryNumber: '' }).expect(200);
    expect(cleared.body).toMatchObject({ nip: null, registryNumber: null });
  });

  it('a number saved before the country changed does not stop other changes', async () => {
    const { save } = await company();
    await save({ nip: '5250000000' }).expect(200);
    await save({ country: 'US' }).expect(200);
    const renamed = await save({ name: 'New name', nip: '5250000000' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'New name', nip: '5250000000' });
    const ein = await save({ nip: '123456789' }).expect(200);
    expect(ein.body.nip).toBe('12-3456789');
  });

  it('a Social Security number is refused and not repeated in the answer', async () => {
    const { save } = await company();
    const refused = await save({ country: 'US', nip: '123-45-6789' }).expect(400);
    expect(refused.body.error.details[0].path).toBe('nip');
    expect(JSON.stringify(refused.body)).not.toContain('6789');
  });

  it('a new company is checked by its own country too', async () => {
    const owner = await signUp(ctx, 'new@example.com');
    const create = (body: object) =>
      ctx
        .http()
        .post('/v1/organizations')
        .set(owner.auth)
        .send({ name: 'Salon', ...body });
    await create({ nip: '123' }).expect(400);
    await create({ country: 'US', nip: '123-45-6789' }).expect(400);
    const made = await create({ country: 'GR', nip: '123456789' }).expect(201);
    expect(made.body.nip).toBe('EL123456789');
  });

  it('clients never see the EIN, not even in the base texts of a salon in Poland', async () => {
    const { owner, save, salon, url } = await company();
    await save({ address: '1 Main St', nip: '5250000000' }).expect(200);
    const before = (await ctx.http().get(salon).set(owner.auth).expect(200)).body.version;
    // Booking is open with the base texts, so the page below is the one clients read.
    await ctx
      .http()
      .patch(salon)
      .set(owner.auth)
      .send({ version: before, onlineBookingEnabled: true, phone: '+48600100200' })
      .expect(200);
    const texts = () => ctx.http().get(`${salon}/legal-templates`).set(owner.auth).expect(200);
    expect((await texts()).body.bookingTerms).toContain('NIP 5250000000');

    await save({ country: 'US', nip: '12-3456789' }).expect(200);
    const base = (await texts()).body;
    expect(JSON.stringify(base)).not.toContain('3456789');
    expect(base.missing).toContain('{NIP}');
    const slug = (await ctx.http().get(salon).set(owner.auth).expect(200)).body.slug as string;
    for (const path of ['', '/legal', '/products', '/reviews', '/free-today']) {
      const res = await ctx.http().get(`/v1/public/locations/${slug}${path}`);
      if (path === '' || path === '/legal') expect(res.status).toBe(200);
      expect(res.text, path).not.toContain('3456789');
    }
    const audit = await ctx.prisma.auditLog.findMany();
    expect(JSON.stringify(audit)).not.toContain('3456789');
    const mail = await ctx.prisma.notificationOutbox.findMany();
    expect(JSON.stringify(mail)).not.toContain('3456789');
    // A member without access to the settings does not get it either (organizations.spec.ts).
    expect((await ctx.http().get(url).set(owner.auth).expect(200)).body.nip).toBe('12-3456789');
  });

  it('only the company itself has these fields in the whole API', () => {
    const doc = JSON.parse(JSON.stringify(buildOpenApiDocument(ctx.app))) as {
      paths: Record<string, unknown>;
      components: { schemas: Record<string, { properties?: object }> };
    };
    const withNumbers = Object.entries(doc.components.schemas)
      .filter(([, schema]) => /"(nip|registryNumber)":/.test(JSON.stringify(schema)))
      .map(([name]) => name);
    expect(withNumbers.filter((name) => !/(Create|Update)\w*$/.test(name))).toEqual([
      'Organization',
      'OrganizationList',
      // N96: only the platform administrators' list, where a salon is found by its NIP.
      'PanelSalon',
      'PanelSalonList',
    ]);
    // Every answer matches its strict schema (openapi.spec.ts), so this is where the EIN can go.
    const names = new Set(withNumbers);
    for (let size = 0; size !== names.size;) {
      size = names.size;
      for (const [name, schema] of Object.entries(doc.components.schemas))
        if ([...names].some((n) => JSON.stringify(schema).includes(`/schemas/${n}"`)))
          names.add(name);
    }
    const open = Object.entries(doc.paths)
      .filter(([, path]) => [...names].some((n) => JSON.stringify(path).includes(`/schemas/${n}"`)))
      .map(([path]) => path);
    expect(open.sort()).toEqual([
      '/v1/admin/salons',
      '/v1/admin/salons/{id}',
      '/v1/organizations',
      '/v1/organizations/{orgId}',
    ]);
    for (const [path, body] of Object.entries(doc.paths))
      if (!path.startsWith('/v1/organizations'))
        expect(JSON.stringify(body), path).not.toMatch(/"(nip|registryNumber)":/);
  });
});
