import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { pl as business } from '../../mobile-business/src/locales/pl';
import { pl as client } from '../../mobile-client/src/locales/pl';
import { freshAddress } from './addresses';
import { signInForBooking } from './booking-account';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { openBusinessMenu, serveApp } from './mobile-app';
import { holdFirstTime, phoneSalon, signInSalon } from './phone-salon';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.setTimeout(120_000);

test('the next client on the phone sees nothing of the previous one', async ({ page, request }) => {
  const app = await serveApp('mobile-client');
  const salon = await phoneSalon(request, app.url, 'Salon J096');
  await salon.online(true);
  try {
    await page.setExtraHTTPHeaders(freshAddress());
    const first = `j096-a-${randomUUID()}@example.com`;
    const second = `j096-b-${randomUUID()}@example.com`;
    await page.goto(`${app.url}/pl/b/${salon.slug}`);
    await holdFirstTime(page, first);
    await page.getByLabel(client.book.name).fill('Pierwsza Osoba');
    await page.getByLabel('Telefon', { exact: true }).fill('600 700 811');
    await page.getByRole('button', { name: client.book.next, exact: true }).click();
    await page.getByRole('button', { name: 'Pomiń', exact: true }).click();
    await page.getByRole('button', { name: client.book.reserve, exact: true }).click();
    await expect(page.getByRole('heading', { name: client.book.doneTitle })).toBeVisible();

    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await expect(page.getByRole('button', { name: /Strzyżenie, Salon J096/ })).toBeVisible();
    await openClientTab(page, 'profile');
    await expect(page.getByText(first).first()).toBeVisible();
    await page.getByRole('button', { name: client.visits.signOut, exact: true }).click();
    const body = page.locator('body');
    for (const text of [first, 'Pierwsza Osoba', '600 700 811'])
      await expect(body).not.toContainText(text);

    await openVisitsSignIn(page);
    await signInForBooking(page, second);
    for (const tab of ['visits', 'home', 'profile'] as const) {
      await openClientTab(page, tab);
      for (const text of [first, 'Pierwsza Osoba', '600 700 811', 'Salon J096, '])
        await expect(body).not.toContainText(text);
    }
    await expect(page.getByText(second).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Strzyżenie, Salon J096/ })).toHaveCount(0);
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    // The accepted rules stay under the person's id: they are never shown to anybody else.
    for (const text of [first, 'Pierwsza', '600700811']) expect(kept).not.toContain(text);
  } finally {
    await salon.online(false);
    app.server.close();
  }
});

test('the next owner on the phone sees only their own salon', async ({ page, request }) => {
  const app = await serveApp('mobile-business');
  try {
    const first = await phoneSalon(request, app.url, 'Salon Alfa');
    const second = await phoneSalon(request, app.url, 'Salon Beta');
    await first.call('post', first.base + '/appointments', {
      serviceId: first.serviceId,
      staffId: first.staffId,
      start: new Date(Math.floor(Date.now() / 300_000) * 300_000).toISOString(),
      alreadyHappened: true,
      customer: { name: 'Klientka Alfa', phone: '+48600700812' },
    });
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await signInSalon(page, first.email);
    const guest = page.getByText(/Klientka Alfa/).first();
    await expect(guest).toBeVisible();
    // Leave an unfinished client behind.
    await page.getByRole('button', { name: business.day.actions, exact: true }).click();
    await page.getByRole('button', { name: business.newVisit.title, exact: true }).click();
    await page.getByRole('button', { name: /^Strzyżenie/ }).click();
    await page
      .getByRole('textbox', { name: business.newVisit.search, exact: true })
      .fill('Niedokończona');
    await page.getByRole('button', { name: business.newVisit.back, exact: true }).click();
    await openBusinessMenu(page, business.signOut);
    await expect(page.getByRole('heading', { name: business.signIn.title })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Alfa');

    await signInSalon(page, second.email);
    await page.getByRole('button', { name: business.day.actions, exact: true }).click();
    await page.getByRole('button', { name: business.newVisit.title, exact: true }).click();
    await page.getByRole('button', { name: /^Strzyżenie/ }).click();
    await expect(
      page.getByRole('textbox', { name: business.newVisit.search, exact: true }),
    ).toHaveValue('');
    await page.getByRole('button', { name: business.newVisit.back, exact: true }).click();
    await page.getByRole('tab', { name: business.clients.open, exact: true }).click();
    await expect(page.locator('body')).not.toContainText('Alfa');
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    for (const text of ['Alfa', 'Niedokończona', first.email]) expect(kept).not.toContain(text);
  } finally {
    app.server.close();
  }
});
