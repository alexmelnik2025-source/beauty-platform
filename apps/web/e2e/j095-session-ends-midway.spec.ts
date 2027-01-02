import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { pl as business } from '../../mobile-business/src/locales/pl';
import { pl as client } from '../../mobile-client/src/locales/pl';
import { freshAddress } from './addresses';
import { signInForBooking } from './booking-account';
import { openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';
import { openNewClient } from './new-visit';
import { holdFirstTime, phoneSalon, signInSalon } from './phone-salon';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.setTimeout(120_000);

test('a client whose session has ended signs in and finishes the same booking', async ({
  page,
  request,
}) => {
  const app = await serveApp('mobile-client');
  const salon = await phoneSalon(request, app.url, 'Salon J095');
  await salon.online(true);
  try {
    const email = `j095-${randomUUID()}@example.com`;
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await openVisitsSignIn(page);
    await signInForBooking(page, email);
    await expect(page.getByRole('tab', { name: client.visits.upcoming })).toBeVisible();
    await page.goto(`${app.url}/pl/b/${salon.slug}`);
    await holdFirstTime(page);
    await page.getByLabel(client.book.name).fill('Anna Kończy');
    await page.getByLabel('Telefon', { exact: true }).fill('600 700 831');
    await page.getByRole('button', { name: client.book.next, exact: true }).click();
    await page.getByTestId('summary-wishes').click();
    await page.getByRole('button', { name: 'W ciszy', exact: true }).click();
    const session = await page.evaluate(() => localStorage.getItem('beauty.client.session'));
    await expect(
      await request.post(app.url + '/v1/client/auth/logout', {
        headers: { Authorization: 'Bearer ' + session },
      }),
    ).toBeOK();

    const reserve = page.getByRole('button', { name: client.book.reserve, exact: true });
    await reserve.click();
    await expect(page.getByRole('textbox', { name: client.signIn.email })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await salon.visits()).toEqual([]);
    await signInForBooking(page, email);
    await expect(page.getByText(/Anna Kończy/).first()).toBeVisible();
    await reserve.click();
    await expect(page.getByRole('heading', { name: client.book.doneTitle })).toBeVisible();
    expect(await salon.visits()).toEqual([
      expect.objectContaining({
        customer: expect.objectContaining({ name: 'Anna Kończy' }),
        wishes: expect.objectContaining({ mood: 'quiet' }),
      }),
    ]);
  } finally {
    await salon.online(false);
    app.server.close();
  }
});

test('an owner whose session has ended signs in and finds the unfinished booking', async ({
  page,
  request,
}) => {
  const app = await serveApp('mobile-business');
  try {
    const salon = await phoneSalon(request, app.url, 'Salon J095');
    const n = business.newVisit;
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    async function openForm() {
      await button(business.day.actions).click();
      await button(n.title).click();
    }
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await signInSalon(page, salon.email);
    await openForm();
    await button(/^Strzyżenie/).click();
    await button(n.nextDay).click();
    await button('12:00').click();
    await openNewClient(page, n, 'Ewa');
    await field(n.name).fill('Ewa Nie Ginie');
    await page.getByLabel(new RegExp('^' + n.phone)).fill('600 700 832');
    await endSession(page);
    await button(new RegExp('^' + n.save)).click();
    await expect(page.getByRole('heading', { name: business.signIn.title })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Ewa Nie Ginie');
    expect(await salon.visits()).toEqual([]);

    await signInSalon(page, salon.email);
    await openForm();
    await expect(field(n.name)).toHaveValue('Ewa Nie Ginie');
    await button(new RegExp('^' + n.save)).click();
    await expect.poll(async () => (await salon.visits()).length).toBe(1);
  } finally {
    app.server.close();
  }
});

/** The owner signs this phone out on another device: neither token works any more. */
async function endSession(page: Page) {
  const refused = { status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Ended' } } };
  const signedOut = page.waitForEvent('framenavigated');
  await page.route('**/v1/**', (route) =>
    /\/auth\/code/.test(route.request().url()) ? route.fallback() : route.fulfill(refused),
  );
  void signedOut.then(() => page.unroute('**/v1/**'));
}
