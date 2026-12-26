import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import { weekdayName, formatPrice } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { addBreak, expectHours, hoursRow, setHours } from './schedule-form';

const url = useAuditPreview();
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function target(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}
const doubleClick = (control: Locator) =>
  control.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
const validation = (path: string) => ({
  status: 400,
  json: { error: { code: 'VALIDATION_ERROR', details: [{ path, message: 'invalid' }] } },
});
for (const locale of LOCALES)
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width, () => {
      test.use({ viewport: { width, height: 820 }, isMobile: true, locale });
      const t = DICTIONARIES[locale],
        u = t.services,
        s = t.schedule;
      async function menu(page: Page) {
        await page.goto(url());
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        const fontSize = () =>
          more
            .getByText(t.navigation.more, { exact: true })
            .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
        const normal = await fontSize();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await fontSize()).toBeCloseTo(normal * 1.3, 1);
        expect(await page.evaluate(() => innerWidth)).toBe(width);
        await more.click();
      }
      test('empty price list, field error and lost create response', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const list: object[] = [];
        let writes = 0;
        await page.route(base + '/service-categories', (r) => r.fulfill({ json: [] }));
        await page.route(base + '/staff-prices', (r) =>
          r.fulfill({ json: { prices: [], durations: [] } }),
        );
        await page.route(base + '/services', (r) => {
          if (r.request().method() === 'GET') return r.fulfill({ json: list });
          if (++writes === 1) return r.fulfill(validation('priceGrosze'));
          list.push({ ...r.request().postDataJSON(), id: 'service', version: 1 });
          return r.abort('connectionreset');
        });
        await menu(page);
        await button(page, u.open).click();
        await expectAuditTextFits(page.getByText(u.none, { exact: true }));
        await button(page, u.addService).click();
        const name = 'Studio ' + 'A'.repeat(90);
        await page.getByRole('textbox', { name: u.name, exact: true }).fill(name);
        const price = page.getByRole('textbox', {
          name: fill(u.price, { currency: 'PLN' }),
          exact: true,
        });
        await price.fill('80');
        const save = button(page, u.save);
        await target(save);
        await doubleClick(save);
        await expect(price).toHaveAccessibleDescription('! ' + u.problem.price);
        expect(writes).toBe(1);
        await price.fill('100000');
        await doubleClick(save);
        await expect(page.getByText(t.offline.title, { exact: true })).toBeVisible();
        await expect(price).toHaveValue('100000');
        await save.click();
        await target(button(page, name));
        await expect(button(page, name)).toHaveAccessibleDescription(
          new RegExp(formatPrice(10000000, 'PLN', locale).replace(/\s/g, '\\s*')),
        );
        expect(writes).toBe(2);
      });
      const role = width === 320 ? 'manager' : 'owner';
      test(role + ' edits languages and split shifts after a day off', async ({ page }) => {
        await installAuditSession(page, role);
        for (const resource of ['members', 'invitations'])
          await page.route('**/v1/organizations/org/' + resource, (r) => r.fulfill({ json: [] }));
        const member = {
          id: 'staff',
          displayName: 'Anna',
          active: true,
          languages: [],
          serviceIds: [],
          specialties: [],
          sortOrder: 0,
        };
        await page.route(base + '/staff', (r) => r.fulfill({ json: [member] }));
        await page.route(base + '/staff/staff/languages', (r) => {
          member.languages = r.request().postDataJSON().languages;
          return r.fulfill({ json: member });
        });
        let writes = 0;
        await page.route(base + '/staff/staff/time-off', (r) => r.fulfill({ json: [] }));
        await page.route(base + '/staff/staff/working-hours', (r) => {
          const put = r.request().method() === 'PUT';
          if (put && ++writes === 1) return r.fulfill(validation('days.0.intervals.1.end'));
          return r.fulfill({
            json: {
              timezone: 'Europe/Warsaw',
              weekly: put ? r.request().postDataJSON().days : [],
              overrides: [],
            },
          });
        });
        await menu(page);
        await button(page, t.businessMenu.teamAndHours).click();
        await button(page, 'Anna').click();
        const toggle = button(page, 'Anna · ' + t.team.languages);
        await target(toggle);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const group = page.getByRole('group', { name: t.team.languages, exact: true });
        const checks = group.getByRole('checkbox');
        await expect(checks).toHaveCount(5);
        for (const box of await checks.all()) {
          await target(box);
          await box.click();
        }
        await group.getByRole('button', { name: t.profile.save }).click();
        await expectAuditTextFits(page.getByText('PL UA RU BY EN', { exact: true }));
        await button(page, '‹ ' + t.team.title).click();
        await button(page, s.teamOpen).click();
        await target(button(page, 'Anna'));
        await button(page, 'Anna').click();
        await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(7);
        const day = weekdayName(2, locale);
        const field = hoursRow(page, day);
        await setHours(page, day, '18:00', '09:00', t);
        const save = button(page, s.saveWeek);
        await save.click();
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(writes).toBe(0);
        await setHours(page, day, '09:00', '18:00', t);
        await addBreak(page, '12:00', '13:00', t);
        await doubleClick(save);
        await expect(field).toHaveAccessibleDescription('! ' + fill(s.badHours, { day }));
        expect(writes).toBe(1);
        await save.click();
        await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
        await expectHours(page, day, '09:00', '18:00', t);
        await expectAuditTextFits(page.getByText(s.break + ' 12:00–13:00', { exact: true }));
        await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(6);
      });
      test('staff see only their own read-only schedule', async ({ page }) => {
        await installAuditSession(page, 'staff');
        const otherReads: string[] = [];
        page.on('request', (request) => {
          if (request.url().includes('/staff/other/')) otherReads.push(request.url());
        });
        await page.route(base + '/staff', (r) =>
          r.fulfill({
            json: [
              {
                id: 'other',
                userId: 'colleague',
                displayName: 'Ola',
                active: true,
                serviceIds: [],
                sortOrder: 0,
              },
              {
                id: 'staff',
                userId: 'user',
                displayName: 'Anna',
                active: true,
                serviceIds: [],
                sortOrder: 1,
              },
            ],
          }),
        );
        await page.route(base + '/staff/staff/time-off', (r) => r.fulfill({ json: [] }));
        await page.route(base + '/staff/staff/working-hours', (r) =>
          r.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
        );
        await menu(page);
        await expect(button(page, s.open)).toBeVisible();
        await expect(button(page, t.businessMenu.teamAndHours)).toHaveCount(0);
        await expect(button(page, u.open)).toHaveCount(0);
        await button(page, s.open).click();
        await expectAuditTextFits(page.getByText(s.readOnly, { exact: true }));
        await expect(button(page, s.saveWeek)).toHaveCount(0);
        await expect(button(page, s.absence)).toHaveCount(0);
        await expect(page.getByText('Ola', { exact: true })).toHaveCount(0);
        expect(otherReads).toEqual([]);
      });
    });
  }
