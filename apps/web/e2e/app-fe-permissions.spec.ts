import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

const r = pl.rights;
const org = '/v1/organizations/fe';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function open(page: Page, role: 'owner' | 'manager') {
  const reads: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'session' },
    '/v1/me': { user: { id: 'user' }, organizations: [{ id: 'fe', name: 'FE', role }] },
    [org + '/locations']: [
      {
        id: 'salon',
        name: 'Salon FE',
        city: 'Warszawa',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
      },
    ],
    [org + '/locations/salon/staff']: [],
    [org + '/members']: [],
    [org + '/invitations']: [],
    [org + '/staff-categories']: [],
    [org + '/permissions']: {
      permissions: [{ key: 'viewClientContacts', default: false }],
      me: { role, permissions: {} },
    },
  };
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path in reads
      ? route.fulfill({ json: reads[path] })
      : route.fulfill({ status: 404, json: {} });
  });
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'session'));
  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, pl.navigation.more).click();
  await button(page, r.open).click();
}

test('the manager sees both empty states in read-only mode', async ({ page }) => {
  await open(page, 'manager');
  for (const text of [r.ownerOnly, r.noPeople, r.noCategories])
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(button(page, r.addCategory)).toHaveCount(0);
  await expect(button(page, r.save)).toHaveCount(0);
});

test('a rejected name is focused and a double submission retries the corrected draft once', async ({
  page,
}) => {
  await open(page, 'owner');
  await button(page, r.addCategory).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  const name = page.getByRole('textbox', { name: r.categoryName });
  const contacts = page.getByRole('checkbox', { name: r.names.viewClientContacts });
  await name.fill('Senior');
  await contacts.check();
  const box = await contacts.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const submissions: unknown[] = [];
  let finish!: () => void;
  const release = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**' + org + '/staff-categories', async (route) => {
    const body = route.request().postDataJSON();
    submissions.push(body);
    if (submissions.length === 1)
      return route.fulfill({ status: 409, json: { error: { code: 'CATEGORY_NAME_TAKEN' } } });
    await release;
    return route.fulfill({
      status: 201,
      json: { ...body, id: 'category', memberCount: 0, version: 1 },
    });
  });
  const save = button(page, r.save);
  await save.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('! ' + pl.error.generic);
  await expect(contacts).toBeChecked();
  await name.fill('Senior FE');
  await save.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  try {
    await expect(save).toBeDisabled();
    await expect(contacts).toBeDisabled();
  } finally {
    finish();
  }
  await expect(page.getByText(r.categorySaved, { exact: true })).toBeVisible();
  expect(submissions).toEqual(
    ['Senior', 'Senior FE'].map((name) => ({ name, permissions: { viewClientContacts: true } })),
  );
});
