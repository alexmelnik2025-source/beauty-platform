import { seedBusinessLocale } from './business-locale';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { shortWeekday } from '../../mobile-business/src/happyHours';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
const org = '**/v1/organizations/gj';
const base = org + '/locations/studio';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));
const doubleSave = (save: Locator) =>
  save.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
async function fits(control: Locator) {
  const box = await control.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
}

test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });
    const t = DICTIONARIES[locale];
    test.beforeEach(async ({ page }) => {
      await seedBusinessLocale(page);
      await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'gj'));
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      await reply(page, '**/v1/auth/refresh', { accessToken: 'access', refreshToken: 'gj' });
      await reply(page, '**/v1/me', {
        user: { id: 'owner' },
        organizations: [{ id: 'gj', name: 'Studio', role: 'owner' }],
      });
      await reply(page, org + '/locations', [
        { id: 'studio', name: 'Studio', city: 'Warszawa', currency: 'PLN' },
      ]);
      await reply(page, base + '/staff', []);
      await reply(page, base + '/services', []);
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    });

    test('services show the invalid price or duration and create once', async ({ page }) => {
      const u = t.services;
      await reply(page, base + '/service-categories', []);
      await reply(page, base + '/staff-prices', { prices: [], durations: [] });
      const name = 'Studio '.repeat(11).trim();
      let writes = 0;
      const service = {
        id: 'cut',
        name,
        active: true,
        staffIds: [],
        categoryId: null,
        durationMinutes: 480,
        priceGrosze: 10000000,
        sortOrder: 0,
      };
      await page.route(base + '/services', (route) => {
        if (route.request().method() === 'POST') {
          writes++;
          return route.fulfill({ status: 201, json: service });
        }
        return route.fulfill({ json: writes ? [service] : [] });
      });
      await button(page, u.open).click();
      await expect(page.getByText(u.none, { exact: true })).toBeVisible();
      await expect(page.getByText(t.products.title, { exact: true })).toHaveCount(0);
      await button(page, u.addService).click();
      await field(page, u.name).fill(name);
      const price = field(page, fill(u.price, { currency: 'PLN' }));
      const duration = field(page, u.duration);
      const save = button(page, u.save);
      await price.fill('3,456');
      await save.click();
      await expect(price).toHaveAccessibleDescription('! ' + u.problem.price);
      await price.fill('100000');
      await expect(price).toHaveAttribute('aria-invalid', 'false');
      await duration.fill('5e1');
      await save.click();
      await expect(duration).toHaveAccessibleDescription('! ' + u.problem.duration);
      expect(writes).toBe(0);
      await duration.fill('480');
      await fits(save);
      await doubleSave(save);
      await expect(button(page, name)).toBeVisible();
      await fits(button(page, name));
      expect(writes).toBe(1);
    });

    test('saving scheduled hours retains the Last Minute rule', async ({ page }) => {
      const h = t.happyHours;
      const writes: { rules: Record<string, unknown>[] }[] = [];
      await page.route(base + '/happy-hours', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: { rules: [] } });
        const data = route.request().postDataJSON();
        writes.push(data);
        return route.fulfill({
          json: {
            rules: data.rules.map((rule: Record<string, unknown>, i: number) => ({
              weekdays: [],
              start: '00:00',
              end: '24:00',
              id: String(i),
              ...rule,
            })),
          },
        });
      });
      await button(page, h.open).click();
      await expect(page.getByText(h.empty, { exact: true })).toBeVisible();
      await button(page, h.add).click();
      await button(page, h.lastMinute).click();
      const hours = field(page, h.lastMinuteHours);
      const percent = field(page, h.percent);
      const save = button(page, h.save);
      await hours.fill('73');
      await save.click();
      await expect(hours).toHaveAccessibleDescription('! ' + h.badLastMinuteHours);
      await hours.fill('1');
      await percent.fill('91');
      await save.click();
      await hours.fill('72');
      await expect(percent).toHaveAccessibleDescription('! ' + h.problem.percent);
      await percent.fill('90');
      await doubleSave(save);
      await expect(
        page.getByText(fill(h.lastMinuteSummary, { hours: '72' }), { exact: true }),
      ).toBeVisible();
      expect(writes).toHaveLength(1);
      await button(page, h.add).click();
      await button(page, h.scheduled).click();
      await button(page, shortWeekday(1, locale)).click();
      await field(page, h.start).fill('12:00');
      const end = field(page, h.end);
      await end.fill('09:00');
      await percent.fill('1');
      await save.click();
      await expect(end).toHaveAccessibleDescription('! ' + h.problem.hours);
      await fits(end);
      await end.fill('13:00');
      await doubleSave(save);
      await expect(page.getByText('−1%', { exact: true })).toBeVisible();
      expect(writes).toHaveLength(2);
      expect(writes[1]!.rules).toHaveLength(2);
      expect(writes[1]!.rules[0]).toMatchObject({
        kind: 'lastMinute',
        lastMinuteHours: 72,
        discountPercent: 90,
      });
    });
  });
}
