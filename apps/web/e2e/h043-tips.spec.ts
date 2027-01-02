import { setPaymentOnVisitDay } from './till-fixture';
import type { Location, Staff } from '@beauty/api-client';
import { expect, test } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';

test.use({ extraHTTPHeaders: freshAddress() });

test('H043: a visit tip reaches the specialist and owner without increasing revenue', async ({
  request,
  page,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [location]: Location[] = await locations.json();
  const base = salon.base + '/locations/' + location!.id;
  const team = await request.get(base + '/staff', { headers });
  await expect(team).toBeOK();
  const staff: Staff[] = await team.json();
  const specialist = staff.find((person) => person.displayName === 'EJ Staff')!;
  const day = addDays(salon.today, -1);
  const visit = await request.post(base + '/appointments', {
    headers,
    data: {
      staffId: specialist.id,
      serviceId: specialist.serviceIds[0],
      start: day + 'T10:00:00Z',
      alreadyHappened: true,
      allowOutsideHours: true,
      paid: true,
      paymentMethod: 'cash',
      customer: { name: 'Jan H043', phone: '+48500600043' },
    },
  });
  await expect(visit).toBeOK();
  setPaymentOnVisitDay((await visit.json()).id);

  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + owner.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/calendar?date=' + day);
  const till = page.getByTestId('till');
  await expect(till).toContainText(/Kasa dnia: 80,00\s*zł/);
  await page.getByRole('button', { name: /Jan H043/ }).click();
  const card = page.getByRole('dialog');
  await card.getByLabel(/Napiwek/).fill('12,37');
  await card.getByRole('button', { name: 'Zapisz napiwek' }).click();
  await expect(card.getByText('Zmieniono napiwek')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(till.getByTestId('till-tips')).toHaveText(/Napiwki 12,37\s*zł/);
  await expect(till).toContainText(/Kasa dnia: 80,00\s*zł/);

  const app = await serveApp('mobile-business');
  const mobile = await browser.newPage({
    viewport: { width: 320, height: 740 },
    isMobile: true,
    locale: 'pl-PL',
  });
  try {
    await seedBusinessLocale(mobile);
    await mobile.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await salon.login('staff')).refreshToken,
    );
    await mobile.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
    await mobile.goto(app.url);
    await mobile.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await stepCalendarDay(mobile, -1);
    await mobile.getByRole('button', { name: /Jan H043/ }).click();
    await expect(mobile.getByText(/^Napiwek: 12,37\s*zł$/)).toBeVisible();
  } finally {
    await mobile.close();
    app.server.close();
  }

  await page.goto('/pl/app/reports');
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  const tips = page.getByTestId('report-tips');
  await expect(tips.getByRole('heading')).toHaveText(/Napiwki: 12,37\s*zł/);
  await expect(tips.getByRole('listitem')).toContainText(/EJ Staff.*12,37\s*zł/);
  const payout = page
    .getByTestId('report-payouts')
    .getByRole('listitem')
    .filter({ hasText: 'EJ Staff' });
  await expect(payout).toContainText(/przychód 80,00\s*zł.*napiwki do wypłaty 12,37\s*zł/);
  await expect(payout.locator('strong')).toHaveText(['EJ Staff', /12,37\s*zł/]);
  await expect(page.getByTestId('report-totals')).toContainText(/Przychód\s*80,00\s*zł/);
});
