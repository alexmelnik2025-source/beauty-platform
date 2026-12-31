import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type {
  Appointment,
  ClientDataExport,
  CustomerDetail,
  Location,
  Staff,
} from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-client/src/i18n';
import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { expectFits } from './app-audit-client-fixture';
import { createRoleSalon } from './app-roles-business-fixture';
import { signInForBooking } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});
const { pl, uk } = DICTIONARIES;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function signIn(page: Page) {
  const email = 'j032-' + randomUUID() + '@example.com';
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  const label = page.getByText(pl.discovery.emailCode, { exact: true });
  const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect.poll(size).toBeCloseTo(normal * 2, 1);
  await expectFits(button(page, pl.signIn.sendCode));
  const verified = page.waitForResponse('**/v1/client/auth/verify');
  await signInForBooking(page, email);
  const { token } = await (await verified).json();
  await openClientTab(page, 'profile');
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  return { email, headers: { Authorization: 'Bearer ' + token } };
}

async function download(page: Page, label: string) {
  const action = button(page, label);
  await expectFits(action);
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()]);
  const data: ClientDataExport = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(file.suggestedFilename()).toBe('my-data-' + data.exportedAt.slice(0, 10) + '.json');
  return data;
}

test('J032: a new client changes visit emails and language and downloads an empty history', async ({
  page,
  request,
}) => {
  const { email, headers } = await signIn(page);
  await button(page, pl.discovery.settings).click();
  await expectFits(page.getByText(pl.visits.downloadDataHint));
  const summary = page.getByRole('switch', { name: profileWords.pl.summary });
  await expect(summary).toBeEnabled();
  await expect(summary).toBeChecked();
  await summary.click();
  await expect(summary).toBeEnabled();
  await expect(summary).not.toBeChecked();
  await button(page, pl.language).click();
  await button(page, 'UA · ' + LANGUAGE_NAMES.uk).click();
  await expect(button(page, uk.language)).toBeEnabled();
  await expect
    .poll(async () => json(await request.get('/v1/client/me', { headers })))
    .toMatchObject({ email, locale: 'uk', receiveVisitSummary: false });
  expect(await download(page, uk.visits.downloadData)).toMatchObject({
    person: { email, locale: 'uk' },
    salons: [],
  });
  await button(page, uk.visits.signOut).click();
  await expect(page.getByLabel(uk.signIn.email, { exact: true })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toHaveCount(0);
});

test('J032: a client export includes booking consents until the owner erases the card', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const [staff] = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const { slug } = await json<Location>(
    await request.patch(base, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin J032',
        privacyPolicy: 'Prywatność J032',
      },
    }),
  );
  const client = await signIn(page);
  const { holdId, holdToken } = await json<{ holdId: string; holdToken: string }>(
    await request.post('/v1/public/locations/' + slug + '/holds', {
      headers: client.headers,
      data: {
        staffId: staff!.id,
        serviceId: staff!.serviceIds[0],
        start: new Date(
          zonedToInstant(addDays(salon.today, 8), 600, 'Europe/Warsaw'),
        ).toISOString(),
      },
    }),
  );
  const name = 'Alicja ' + 'Ż'.repeat(93);
  await expect(
    await request.post('/v1/client/holds/' + holdId + '/confirm', {
      headers: client.headers,
      data: {
        holdToken,
        name,
        phone: '+48600100032',
        locale: 'pl',
        acceptTerms: true,
        marketingConsent: true,
      },
    }),
  ).toBeOK();
  await expect(
    await request.post('/v1/client/appointments/' + holdId + '/cancel', {
      headers: client.headers,
      data: {},
    }),
  ).toBeOK();
  await page.reload();
  await openClientTab(page, 'profile');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectFits(page.getByText(name, { exact: true }));
  const before = await download(page, pl.visits.downloadData);
  expect(before.salons).toMatchObject([
    {
      client: { name, email: client.email },
      consents: expect.arrayContaining([
        expect.objectContaining({ type: 'booking_terms', granted: true }),
        expect.objectContaining({ type: 'marketing', granted: true }),
      ]),
      visits: [{ status: 'cancelled' }],
    },
  ]);

  // Only the salon owner can erase a card. The client's account remains active.
  const visit = await json<Appointment>(
    await request.get(base + '/appointments/' + holdId, { headers }),
  );
  const path = salon.base + '/customers/' + visit.customer!.id;
  const card = await json<CustomerDetail>(await request.get(path, { headers }));
  expect(card.email).toBe(client.email);
  await expect(
    await request.post(path + '/anonymize', { headers, data: { version: card.version } }),
  ).toBeOK();
  const after = await download(page, pl.visits.downloadData);
  expect(after).toMatchObject({ person: { email: client.email }, salons: [] });
  expect(JSON.stringify(after)).not.toContain(name);
  const contact = page.waitForResponse('**/v1/client/me/contact');
  await page.reload();
  await openClientTab(page, 'profile');
  expect(await (await contact).json()).toMatchObject({
    email: client.email,
    name: null,
    phone: null,
  });
  await expect(page.getByText(client.email, { exact: true })).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
});
