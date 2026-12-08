import { expect, test, type Page } from '@playwright/test';
import { shortWeekday } from '../../mobile-business/src/happyHours';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

const org = '**/v1/organizations/eo';
const base = org + '/locations/studio';
const longName = 'Specjalistka'.repeat(6);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'eo'));
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply(page, '**/v1/auth/refresh', { accessToken: 'access', refreshToken: 'eo' });
  await reply(page, '**/v1/me', {
    user: { id: 'owner' },
    organizations: [{ id: 'eo', name: 'Studio', role: 'owner' }],
  });
  await reply(page, org + '/locations', [
    { id: 'studio', name: 'Studio', city: 'Warszawa', currency: 'PLN' },
  ]);
  await reply(page, base + '/staff', [
    { id: 'staff', displayName: longName, active: true, sortOrder: 0 },
  ]);
  await page.goto(app.url);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
});

test('promotions mark the incorrect time, fit a long staff name and keep removal open offline', async ({
  page,
}) => {
  const h = pl.happyHours;
  await reply(page, base + '/services', []);
  const rule = {
    id: 'r1',
    kind: 'hours',
    weekdays: [1],
    start: '10:00',
    end: '11:00',
    staffIds: [],
    serviceIds: [],
    discountPercent: 10,
  };
  let writes = 0;
  await page.route(base + '/happy-hours', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { rules: [rule] } });
    if (++writes === 1) return route.abort('internetdisconnected');
    return route.fulfill({ json: { rules: [] } });
  });
  await openBusinessMenu(page, h.open);
  await button(page, h.add).click();
  await button(page, h.scheduled).click();
  await button(page, shortWeekday(1, 'pl')).click();
  await button(page, 'Mistrzowie: wszyscy').click();
  await button(page, longName).click();
  await expect(button(page, longName)).toHaveAttribute('aria-pressed', 'true');
  const bounds = await button(page, longName).boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  const start = page.getByRole('textbox', { name: h.start, exact: true });
  const end = page.getByRole('textbox', { name: h.end, exact: true });
  await start.fill('25:00');
  await end.fill('12:00');
  await button(page, h.save).click();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(end).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByRole('alert')).toContainText(h.problem.clock);
  expect(writes).toBe(0);
  await button(page, h.cancel).click();
  await page.getByRole('button', { name: new RegExp('^' + h.removeOne.split('{')[0]) }).click();
  const confirm = button(page, h.removeYes);
  await confirm.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(confirm).toBeEnabled();
  expect(writes).toBe(1);
  await confirm.click();
  await expect(page.getByText(h.empty, { exact: true })).toBeVisible();
  expect(writes).toBe(2);
});

test('the price list retries a failed refresh after a successful write without repeating it', async ({
  page,
}) => {
  const u = pl.services;
  const name = 'Usługa EO';
  let created = false;
  let disconnected = true;
  let writes = 0;
  await reply(page, base + '/staff-prices', { prices: [], durations: [] });
  await reply(page, base + '/service-categories', []);
  const service = {
    id: 's1',
    name,
    active: true,
    staffIds: ['staff'],
    categoryId: null,
    durationMinutes: 30,
    priceGrosze: 9000,
    sortOrder: 1,
  };
  await page.route(base + '/services', (route) => {
    if (route.request().method() === 'POST') {
      writes++;
      created = true;
      return route.fulfill({ status: 201, json: service });
    }
    if (created && disconnected) return route.abort('internetdisconnected');
    return route.fulfill({ json: created ? [service] : [] });
  });
  await openBusinessMenu(page, u.open);
  await expect(page.getByText(u.none, { exact: true })).toBeVisible();
  await button(page, u.addService).click();
  await page.getByLabel(u.name, { exact: true }).fill(name);
  await page.getByLabel(u.price.replace('{currency}', 'PLN'), { exact: true }).fill('90');
  await button(page, u.save).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  disconnected = false;
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(button(page, name)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(writes).toBe(1);
});

test('a duplicate team invitation marks the email field and lets the owner correct it', async ({
  page,
}) => {
  const z = pl.team;
  await reply(page, org + '/members', []);
  await page.route(org + '/invitations', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: [] })
      : route.fulfill({ status: 409, json: { error: { code: 'ALREADY_MEMBER' } } }),
  );
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, z.newPerson).click();
  const email = page.getByRole('textbox', { name: z.email, exact: true });
  await email.fill('existing@example.org');
  await button(page, z.send).click();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText(z.problem.alreadyMember);
  await email.fill('next@example.org');
  await expect(email).toHaveAttribute('aria-invalid', 'false');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
