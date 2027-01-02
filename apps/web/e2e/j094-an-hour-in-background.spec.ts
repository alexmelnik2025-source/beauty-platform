import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { pl as business } from '../../mobile-business/src/locales/pl';
import { pl as client } from '../../mobile-client/src/locales/pl';
import { freshAddress } from './addresses';
import { serveApp } from './mobile-app';
import { openNewClient } from './new-visit';
import { holdFirstTime, leaveFor, phoneSalon, signInSalon } from './phone-salon';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.setTimeout(120_000);

test('a client returns to a booking after an hour: contacts stay, the time is chosen again', async ({
  page,
  request,
}) => {
  const app = await serveApp('mobile-client');
  const salon = await phoneSalon(request, app.url, 'Salon J094');
  // The first free time is tomorrow after noon: late in the evening today could have one time only,
  // and this client holds it.
  const now = new Date();
  const { version } = await salon.call('get', salon.base);
  await salon.call('patch', salon.base, {
    version,
    minLeadMinutes: 36 * 60 - now.getUTCHours() * 60 - now.getUTCMinutes(),
  });
  await salon.online(true);
  try {
    await page.clock.install();
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(`${app.url}/pl/b/${salon.slug}`);
    await holdFirstTime(page, `j094-${randomUUID()}@example.com`);
    const name = page.getByLabel(client.book.name);
    const phone = page.getByLabel('Telefon', { exact: true });
    await name.fill('Anna Wraca');
    await phone.fill('600 700 821');
    await leaveFor(page, 60);
    // Only the phone's clock was moved: the server's answers must be an hour later too.
    await page.route('**/holds', async (route) => {
      const response = await route.fetch();
      const hold = await response.json();
      const expiresAt = new Date(Date.parse(hold.expiresAt) + 3_600_000).toISOString();
      await route.fulfill({ response, json: { ...hold, expiresAt } });
    });

    await expect(page.getByText(client.book.HOLD_EXPIRED, { exact: true })).toHaveCount(1);
    await page
      .getByRole('button', { name: /^\d{2}:\d{2}/ })
      .last()
      .click();
    await expect(name).toHaveValue('Anna Wraca');
    await expect(phone).toHaveValue('600 700 821');
    await page.getByRole('button', { name: client.book.next, exact: true }).click();
    await page.getByRole('button', { name: 'Pomiń', exact: true }).click();
    await page.getByRole('button', { name: client.book.reserve, exact: true }).click();
    await expect(page.getByRole('heading', { name: client.book.doneTitle })).toBeVisible();
    expect(await salon.visits()).toEqual([
      expect.objectContaining({ customer: expect.objectContaining({ name: 'Anna Wraca' }) }),
    ]);
  } finally {
    await salon.online(false);
    app.server.close();
  }
});

test('an unfinished salon booking survives an hour in the background and a restart', async ({
  page,
  request,
}) => {
  const app = await serveApp('mobile-business');
  try {
    const salon = await phoneSalon(request, app.url, 'Salon J094');
    const n = business.newVisit;
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    async function openForm() {
      await button(business.day.actions).click();
      await button(n.title).click();
    }
    await page.clock.install();
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await signInSalon(page, salon.email);
    await openForm();
    await button(/^Strzyżenie/).click();
    await button(n.nextDay).click();
    await button('12:00').click();
    await openNewClient(page, n, 'Ewa');
    await field(n.name).fill('Ewa Czeka');
    await page.getByLabel(new RegExp('^' + n.phone)).fill('600 700 822');
    await leaveFor(page, 60);
    await expect(field(n.name)).toHaveValue('Ewa Czeka');

    // The phone may close the app while it is in the background.
    await page.reload();
    await openForm();
    await expect(field(n.name)).toHaveValue('Ewa Czeka');
    await button(new RegExp('^' + n.save)).click();
    await expect(page.getByText('Ewa Czeka').first()).toBeVisible();
    await expect.poll(async () => (await salon.visits()).length).toBe(1);
    expect(await salon.visits()).toEqual([
      expect.objectContaining({
        time: '12:00',
        customer: expect.objectContaining({ name: 'Ewa Czeka', phone: '+48600700822' }),
      }),
    ]);
  } finally {
    app.server.close();
  }
});
