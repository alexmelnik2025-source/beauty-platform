import { dragStaff } from './app-so1-drag';
import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

const org = '**/v1/organizations/org';
const location = org + '/locations/salon';
const salon = {
  id: 'salon',
  name: 'Salon DZ',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));
const staff = [
  { id: 'a', displayName: 'Anna', active: true, sortOrder: 0 },
  { id: 'b', displayName: 'Basia', active: true, sortOrder: 1 },
  { id: 'c', displayName: 'Celina', active: true, sortOrder: 2 },
  { id: 'd', displayName: 'Daria', active: true, sortOrder: 3 },
];

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'so1-team'));
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply(page, '**/v1/auth/refresh', { accessToken: 'access', refreshToken: 'so1-team' });
  await reply(page, '**/v1/me', {
    user: { id: 'owner' },
    organizations: [{ id: 'org', name: salon.name, role: 'owner' }],
  });
  await reply(page, org + '/locations', [salon]);
  await reply(page, location + '/staff', staff);
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  const label = button(page, pl.businessMenu.teamAndHours).getByText(pl.businessMenu.teamAndHours, {
    exact: true,
  });
  const fontSize = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const originalSize = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await fontSize()).toBeCloseTo(originalSize * 1.3, 1);
});

for (const width of [320, 390]) {
  test('drag staff and restore order after a failed save at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await reply(page, org + '/members', []);
    await reply(page, org + '/invitations', []);
    await button(page, pl.businessMenu.teamAndHours).click();
    await button(page, pl.schedule.teamOpen).click();
    await expect(page.getByText(/Przytrzymaj i przeciągnij/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const orders: string[][] = [];
    await page.route(location + '/staff/order', (route) => {
      const { staffIds } = route.request().postDataJSON();
      orders.push(staffIds);
      if (orders.length === 2) return route.fulfill({ status: 500, json: {} });
      return route.fulfill({
        json: staff.map((row) => ({ ...row, sortOrder: staffIds.indexOf(row.id) })),
      });
    });
    const rows = page.getByRole('button', { name: /^(Anna|Basia|Celina|Daria)$/ });
    await dragStaff(page, 'Anna', 'Celina');
    await expect(page.getByText(pl.staffProfile.orderSaved)).toBeVisible();
    await expect(rows.nth(2)).toHaveAccessibleName('Anna');
    await dragStaff(page, 'Anna', 'Basia');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(rows.nth(2)).toHaveAccessibleName('Anna');
    expect(orders).toEqual([
      ['b', 'c', 'a', 'd'],
      ['a', 'b', 'c', 'd'],
    ]);
    await button(page, 'Anna').click();
    await expect(page.getByRole('heading', { name: 'Grafik: Anna' })).toBeVisible();
  });
}
