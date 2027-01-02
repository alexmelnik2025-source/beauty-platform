import { expect, test, type APIResponse } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test('J001: the owner switches between all specialists and one across booked and empty days', async ({
  request,
  page,
}) => {
  // Two simultaneous appointments tomorrow, neither client has an email.
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await json<{ id: string }[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + locations[0]!.id;
  const create = async (path: string, data: object) =>
    json<{ id: string }>(await request.post(base + path, { headers, data }));
  const service = await create('/services', {
    name: 'Konsultacja',
    durationMinutes: 60,
    priceGrosze: 0,
  });
  const specialist = 'Aleksandra ' + 'Nowakowska'.repeat(6);
  const staff = await create('/staff', { displayName: specialist, serviceIds: [service.id] });
  const customer = 'Karolina ' + 'Kowalska'.repeat(10);
  const walkIn = await create('/appointments', {
    staffId: staff.id,
    serviceId: service.id,
    start: addDays(salon.today, -1) + 'T10:00:00Z',
    customer: { name: customer, phone: '' },
    alreadyHappened: true,
  });

  const { refreshToken } = await salon.login('owner');
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    refreshToken,
  );
  await page.clock.setFixedTime(new Date(salon.today + 'T08:00:00Z'));
  const app = await serveApp('mobile-business');
  try {
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const filter = page.getByTestId('calendar-filter');
    const all = filter.getByRole('button', { name: /Wszyscy/ });
    const columns = page.getByTestId(/^calendar-column-/);
    const visits = page.getByTestId(/^calendar-visit-/);
    const clientCard = (name: string) =>
      page.getByRole('button', { name: 'Karta klienta: ' + name, exact: true });
    const back = page.getByRole('button', { name: '‹ Wróć', exact: true });
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(columns).toHaveCount(3);
    await expect(visits).toHaveCount(0);

    await stepCalendarDay(page, 1);
    const own = page.getByRole('button', { name: /EJ Own Client · EJ Cut( · .+)?$/ });
    const other = page.getByRole('button', { name: /EJ Other Client · EJ Cut( · .+)?$/ });
    await expect(columns.filter({ hasText: 'EJ Staff' })).toContainText('EJ Own Client');
    await expect(columns.filter({ hasText: 'EJ Colleague' })).toContainText('EJ Other Client');
    await other.click();
    await expect(clientCard('EJ Other Client')).toBeVisible();
    await back.click();

    await filter.getByRole('button', { name: /EJ Staff/ }).click();
    await expect(columns).toHaveCount(1);
    await expect(visits).toHaveCount(1);
    await expect(own).toBeVisible();
    await expect(other).toHaveCount(0);
    await own.click();
    await expect(clientCard('EJ Own Client')).toBeVisible();
    await back.click();
    await stepCalendarDay(page, -1);
    await expect(columns).toHaveCount(1);
    await expect(visits).toHaveCount(0);

    await expect(filter.getByRole('button', { pressed: true })).toHaveAccessibleName(/EJ Staff/);
    await filter.getByRole('button', { name: specialist }).click();
    await stepCalendarDay(page, -1);
    const card = page.getByTestId('calendar-visit-' + walkIn.id);
    await expect(page.getByTestId('calendar-column-' + staff.id)).toContainText(customer);
    await expect(columns).toHaveCount(1);
    await all.click();
    await expect(columns).toHaveCount(3);
    await expect(visits).toHaveCount(1);
    await card.click();
    await expect(clientCard(customer)).toBeVisible();
  } finally {
    app.server.close();
  }
});
