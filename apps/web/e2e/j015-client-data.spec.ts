import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  test,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { waitForEmail } from './mailpit';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
const c = t.clients;
const privacy = t.clientPrivacy;
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
  return res.status() === 204 ? (undefined as T) : res.json();
}

async function salon(request: APIRequestContext, page: Page) {
  const run = randomUUID();
  const email = `j015-owner-${run}@example.com`;
  const password = randomUUID();
  const salonName = `J015 ${run}`;
  const ownerIp = freshAddress();
  await json(
    await request.post('/v1/auth/register', {
      headers: ownerIp,
      data: { email, password, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const verify = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await request.post('/v1/auth/verify-email', {
      data: { token: decodeURIComponent(verify!) },
    }),
  );
  const login = await json<{ accessToken: string; refreshToken: string }>(
    await request.post('/v1/auth/login', {
      headers: ownerIp,
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: salonName } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: salonName,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Prywatność\n\nAdministratorem danych jest salon.',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;

  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    login.refreshToken,
  );
  return { owner, base, location, customers: `/v1/organizations/${org.id}/customers` };
}

async function openCard(page: Page, name: string, consent: boolean) {
  await page.goto(preview());
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  const input = page.getByRole('textbox', { name: c.search });
  const size = () => input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(before * 2, 1);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(c.card + ': ' + name).click();
  await expect(
    page.getByText(c.marketing + ': ' + (consent ? c.yes : c.no), { exact: true }),
  ).toBeVisible();
  return button;
}

async function download(page: Page, id: string) {
  const control = page.getByRole('button', { name: privacy.download, exact: true });
  await expectAuditTextFits(control);
  const pending = page.waitForEvent('download');
  await control.click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('client-' + id + '.json');
  return JSON.parse(await readFile(await file.path(), 'utf8')) as { client: object };
}

test('J015: save notes and tags, export and erase a long card without email or visits', async ({
  request,
  page,
}) => {
  const { owner, customers } = await salon(request, page);
  const name = 'Anna ' + 'Ż'.repeat(95);
  const phone = '+48600456789';
  const { id } = await json<{ id: string }>(
    await request.post(customers, { headers: owner, data: { name, phone } }),
  );
  const button = await openCard(page, name, false);
  const note = 'Bez zapachu.\nTylko nożyczki.';
  const tags = ['Stała', 'Łódź'];
  await button(c.edit).click();
  await page.getByRole('textbox', { name: c.note, exact: true }).fill(note);
  await page.getByRole('textbox', { name: c.tags, exact: true }).fill('Stała, Łódź, Stała');
  await expectAuditTextFits(button(c.save));
  await button(c.save).click();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  for (const tag of tags) await expect(page.getByText(tag, { exact: true })).toBeVisible();
  await button(t.navigation.more).click();
  const file = await download(page, id);
  expect(file).toMatchObject({
    client: { id, name, phone, email: null },
    consents: [],
    visits: [],
  });
  // N103: the salon's own notes and tags are not in the client's file.
  expect(file.client).not.toHaveProperty('note');
  expect(file.client).not.toHaveProperty('tags');
  await button(privacy.erase).click();
  await expectAuditTextFits(button(privacy.yes));
  await button(privacy.yes).click();
  await expect(page.getByRole('heading', { name: '—', exact: true })).toBeVisible();
  await expect(page.getByText(note, { exact: true })).toHaveCount(0);
  await expect(button(c.edit)).toHaveCount(0);
  expect(await json(await request.get(customers + '/' + id, { headers: owner }))).toMatchObject({
    name: '—',
    phone: '',
    email: null,
    note: null,
    tags: [],
    anonymizedAt: expect.any(String),
  });
  await button(c.back).click();
  await expect(page.getByText(c.emptyHint)).toBeVisible();
  await expect(button(c.card + ': ' + name)).toHaveCount(0);
});

test('J015: export booking and marketing consent and keep a client with an upcoming visit', async ({
  request,
  page,
}) => {
  const { owner, customers, base, location } = await salon(request, page);
  const email = `j015-client-${randomUUID()}@example.com`;
  const service = await json<{ id: string }>(
    await request.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff = await json<{ id: string }>(
    await request.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  await json(
    await request.put(`${base}/staff/${staff.id}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '21:00' }],
        })),
      },
    }),
  );

  const clientIp = freshAddress();
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const free = await json<{ slots: { start: string }[] }>(
    await request.get(`/v1/public/locations/${location.slug}/availability`, {
      headers: clientIp,
      params: { serviceId: service.id, staffId: staff.id, from: day, to: day },
    }),
  );
  const hold = await json<{ holdId: string; holdToken: string }>(
    await request.post(`/v1/public/locations/${location.slug}/holds`, {
      headers: clientIp,
      data: { serviceId: service.id, staffId: staff.id, start: free.slots[0]!.start },
    }),
  );
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/code`, {
      headers: clientIp,
      data: {
        holdToken: hold.holdToken,
        name: 'Piotr Zieliński',
        phone: '+48 600 300 200',
        email,
        locale: 'pl',
        acceptTerms: true,
        marketingConsent: true,
      },
    }),
  );
  const codeMail = await waitForEmail(email, /Kod potwierdzenia/);
  await json(
    await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
      headers: clientIp,
      data: { holdToken: hold.holdToken, code: /\b(\d{6})\b/.exec(codeMail.text)![1] },
    }),
  );
  const clients = await json<{ id: string }[]>(
    await request.get(customers, {
      headers: owner,
      params: { search: email },
    }),
  );
  const customerId = clients[0]!.id;

  const button = await openCard(page, 'Piotr Zieliński', true);
  await button(t.navigation.more).click();
  expect(await download(page, customerId)).toMatchObject({
    client: { id: customerId, email },
    consents: expect.arrayContaining([
      expect.objectContaining({ type: 'marketing', granted: true }),
      expect.objectContaining({ type: 'booking_terms', granted: true }),
    ]),
    visits: [{ service: 'Strzyżenie męskie' }],
  });
  await button(privacy.erase).click();
  await button(privacy.yes).click();
  await expect(page.getByText(privacy.upcoming + ' (1)', { exact: true })).toBeVisible();
  expect(
    await json(await request.get(customers + '/' + customerId, { headers: owner })),
  ).toMatchObject({ email, marketingConsent: true, anonymizedAt: null });
});
