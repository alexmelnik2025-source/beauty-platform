import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const org = { id: 'org', name: 'Firma LW', role: 'owner' };
const locations = '/v1/organizations/org/locations';

async function touchTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const width of [320, 1280]) {
  test.describe('PL ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test('creates the first salon after a failed location request and switches setup lists', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      let companies = 0;
      const posts: unknown[] = [];
      await page.route('**/v1/me', (route) =>
        route.fulfill({ json: { user: { id: 'owner' }, organizations: companies ? [org] : [] } }),
      );
      await page.route('**/v1/organizations', (route) => {
        companies++;
        return route.fulfill({ status: 201, json: org });
      });
      const first = { id: 'loc', name: 'Salon LW', city: 'Łódź' };
      const second = { id: 'second', name: 'Salon LW', city: 'Gdynia' };
      let addSecond = false;
      await page.route('**' + locations, (route) => {
        if (route.request().method() === 'GET')
          return route.fulfill({
            json: addSecond ? [first, second] : posts.length >= 2 ? [first] : [],
          });
        posts.push(route.request().postDataJSON());
        return posts.length === 1
          ? route.abort('connectionreset')
          : route.fulfill({ status: 201, json: first });
      });
      await page.goto(app.url);
      const none = page.getByText(pl.salons.none, { exact: true });
      await expect(none).toBeVisible();
      const fontSize = () => none.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(normal * 1.3, 1);
      const create = button(page, pl.salons.create);
      await touchTarget(create);
      await create.click();
      const submit = button(page, pl.newSalon.create);
      const company = field(page, pl.newSalon.orgName);
      await submit.click();
      await expect(company).toBeFocused();
      await expect(company).toHaveAccessibleDescription('! ' + pl.newSalon.badOrgName);
      await expectAuditTextFits(page.getByRole('alert'));
      await company.fill('  ' + org.name + '  ');
      const name = field(page, pl.newSalon.locationName);
      const address = field(page, pl.salon.address);
      const town = field(page, pl.salon.city);
      const postal = field(page, pl.salon.postalCode);
      await name.fill(first.name);
      await address.fill('Rynek 2');
      await town.fill(first.city);
      await postal.fill('90001');
      await touchTarget(postal);
      await touchTarget(submit);
      await submit.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(company).toHaveValue(org.name);
      await expect(company).not.toBeEditable();
      await expect(address).toHaveValue('Rynek 2');
      await expect(postal).toHaveValue('90001');
      expect([companies, posts.length]).toEqual([1, 1]);
      await submit.click();
      const card = page.getByRole('group', { name: pl.setup.title });
      const more = card.getByRole('button', { name: pl.navigation.more + ': ' + pl.setup.title });
      await more.click();
      await expect(card.getByRole('checkbox')).toHaveCount(0);
      expect(companies).toBe(1);
      expect(posts).toHaveLength(2);
      expect(posts[0]).toMatchObject({
        name: first.name,
        addressLine: 'Rynek 2',
        city: first.city,
        postalCode: '90-001',
      });
      expect(posts[1]).toEqual(posts[0]);

      addSecond = true;
      await page.route('**' + locations + '/second', (route) =>
        route.fulfill({ json: { onlineBookingEnabled: false } }),
      );
      await page.route('**' + locations + '/second/services', (route) =>
        route.fulfill({ json: [{ id: 'service', active: true }] }),
      );
      await page.route('**' + locations + '/second/staff', (route) => route.fulfill({ json: [] }));
      await page.reload();
      const choice = (city: string) => button(page, first.name).filter({ hasText: city });
      await expect(choice(second.city)).toHaveAccessibleDescription(
        org.name + ' · ' + second.city + ' · ' + pl.salons.role.owner,
      );
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await touchTarget(choice(second.city));
      await choice(second.city).click();
      await more.click();
      await expect(
        card.getByRole('checkbox', {
          name: '1. ' + pl.setup.steps.services + ' — ' + pl.setup.doneLabel,
        }),
      ).toBeChecked();
      await openBusinessMenu(page, pl.changeSalon);
      await choice(first.city).click();
      await more.click();
      await expect(
        card.getByRole('button', {
          name: pl.setup.go + ': ' + pl.setup.steps.services + ' — ' + pl.setup.todoLabel,
        }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('renders translated picker, form, validation and setup steps', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'owner');
      await page.route(
        '**/v1/me',
        (route) => route.fulfill({ json: { user: { id: 'user' }, organizations: [] } }),
        { times: 1 },
      );
      await page.goto(app.url);
      await expect(page.getByText(t.salons.none, { exact: true })).toBeVisible();
      await button(page, t.salons.create).click();
      await button(page, t.newSalon.create).click();
      await expect(field(page, t.newSalon.orgName)).toHaveAccessibleDescription(
        '! ' + t.newSalon.badOrgName,
      );
      await expect(field(page, t.salon.address)).toBeVisible();
      await page.reload();
      const card = page.getByRole('group', { name: t.setup.title });
      await card.getByRole('button', { name: t.navigation.more + ': ' + t.setup.title }).click();
      for (const step of Object.values(t.setup.steps))
        await expect(card.getByText(step, { exact: true })).toBeVisible();
    });
  });
}
