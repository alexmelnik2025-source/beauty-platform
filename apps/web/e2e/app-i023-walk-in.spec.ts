import { randomUUID } from 'node:crypto';
import type { Location } from '@beauty/api-client';
import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { openDay, serveApp } from './mobile-app';
import { openNewClient, openOtherTime } from './new-visit';
import { visitCheckout } from './visit-checkout';

const phone = {
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'Europe/Warsaw',
};
test.use({ ...phone, extraHTTPHeaders: freshAddress() });
const enlarge = (page: Page) =>
  page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
const row = (page: Page) => page.getByRole('button', { name: /Jan I023 · EJ Cut( · .+)?$/ });

test('I023: a walk-in without contacts is settled once and leaves the unpaid list', async ({
  page: owner,
  request,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  // With cash counting enabled the day shows unpaid visits even before its first receipt.
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [location]: Location[] = await locations.json();
  await expect(
    await request.patch(salon.base + '/locations/' + location!.id, {
      headers,
      data: { version: location!.version, countCash: true, settlementMode: 'required' },
    }),
  ).toBeOK();
  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  const staff = await browser.newPage(phone);
  const guest = await browser.newPage(phone);
  try {
    // The walk-in has no account identifier. A signed-in client must not inherit the visit.
    const email = 'i023-' + randomUUID() + '@example.com';
    await expect(
      await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
    const login = await request.post('/v1/client/auth/verify', {
      data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile', locale: 'pl' },
    });
    await expect(login).toBeOK();
    await guest.addInitScript(
      (token) => {
        if (!localStorage.getItem('beauty.client.session'))
          localStorage.setItem('beauty.client.session', token);
      },
      (await login.json()).token,
    );
    async function checkClient() {
      await guest.goto(client.url);
      await enlarge(guest);
      await openClientTab(guest, 'visits');
      await expect(guest.getByText('Nie masz zaplanowanych wizyt.')).toBeVisible();
      await guest.getByRole('tab', { name: 'Minione' }).click();
      await expect(guest.getByText('Tu pojawią się Twoje wcześniejsze wizyty.')).toBeVisible();
    }
    const fiveMinutes = 5 * 60_000;
    const now = new Date(Math.floor(Date.now() / fiveMinutes) * fiveMinutes);
    const time = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      hour: '2-digit',
      minute: '2-digit',
    }).format(now);
    for (const [page, role] of [
      [owner, 'owner'],
      [staff, 'staff'],
    ] as const) {
      await seedBusinessLocale(page);
      await page.clock.setFixedTime(now);
      await page.addInitScript(
        (token) => {
          if (!localStorage.getItem('beauty.business.refreshToken'))
            localStorage.setItem('beauty.business.refreshToken', token);
        },
        (await salon.login(role)).refreshToken,
      );
      await openDay(page, () => page.goto(business.url));
      await enlarge(page);
      await expect(row(page)).toHaveCount(0);
    }
    const button = (name: string | RegExp) =>
      owner.getByRole('button', { name, exact: typeof name === 'string' });
    const n = pl.newVisit;
    await button(pl.day.actions).click();
    await button(n.title).click();
    await button(/^EJ Cut ·/).click();
    await button('EJ Staff').click();
    await openOtherTime(owner, n);
    await owner.getByRole('checkbox', { name: n.walkIn }).click();
    await owner.getByLabel(n.startTime).fill(time);
    await openNewClient(owner, n, 'Jan I023');
    await button(n.save + ' · 80 zł').click();
    await expect(owner.getByText(pl.visit.status.completed, { exact: true })).toBeVisible();
    await expect(owner.getByText(pl.visit.contactsHidden)).toHaveCount(0);
    await button(pl.visit.back).click();
    await expect(row(owner)).toBeVisible();
    await openDay(staff, () => staff.reload());
    await enlarge(staff);
    await expect(row(staff)).toHaveAccessibleName(
      time + ' Jan I023 · EJ Cut · Odbyła się · Nieopłacone',
    );
    await row(staff).click();
    await expect(staff.getByText(pl.visit.status.completed, { exact: true })).toBeVisible();
    await expect(visitCheckout(staff).open).toBeVisible();
    await checkClient();
    await owner.getByTestId('calendar-summary-action').click();
    const revenue = owner.getByTestId('day-top');
    await expect(revenue).toHaveAccessibleName(/Przychód · 0(?:,00)?\s*zł ·/);
    await expect(owner.getByText('przyszli, nieopłacone: 1')).toBeVisible();
    await owner.getByTestId('day-summary-back').click();
    await row(owner).click();
    const checkout = visitCheckout(owner);
    await checkout.open.click();
    await checkout.method('cash').click();
    await checkout.pay.click();
    const paid = '✓ Opłacono · gotówka';
    await expect(owner.getByText(paid, { exact: true })).toBeVisible();
    for (const page of [staff, owner]) {
      await openDay(page, () => page.reload());
      await enlarge(page);
      await expect(row(page)).toHaveCount(1);
      await row(page).click();
      await expect(page.getByText(paid, { exact: true })).toBeVisible();
      await expect(visitCheckout(page).open).toHaveCount(0);
    }
    await button(pl.visit.back).click();
    await owner.getByTestId('calendar-summary-action').click();
    await expect(revenue).toHaveAccessibleName(/Przychód · 80(?:,00)?\s*zł ·/);
    await expect(owner.getByTestId('till')).toBeVisible();
    await expect(owner.getByText(/przyszli, nieopłacone/)).toHaveCount(0);
    await checkClient();
  } finally {
    await staff.close();
    await guest.close();
    business.server.close();
    client.server.close();
  }
});
