import { expect, test, type Locator, type Page } from '@playwright/test';
import { LOCALES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function enlargeText(page: Page) {
  await page.addStyleTag({ content: 'input, [dir="auto"] { font-size: 24px !important }' });
}

async function expectCentered(button: Locator) {
  await expect(button).toBeVisible();
  const result = await button.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element.querySelector('[dir="auto"]')!);
    const text = range.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return {
      height: box.height,
      textHeight: text.height,
      dx: Math.abs(text.left + text.width / 2 - box.left - box.width / 2),
      dy: Math.abs(text.top + text.height / 2 - box.top - box.height / 2),
    };
  });
  expect(result.height).toBeGreaterThanOrEqual(44);
  expect(result.textHeight).toBeGreaterThanOrEqual(24);
  expect(result.dx).toBeLessThanOrEqual(2);
  expect(result.dy).toBeLessThanOrEqual(2);
}

async function expectHint(field: Locator, hint: string) {
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute('placeholder', hint);
  await expect(field).toHaveValue('');
  const fits = await field.evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = style.fontSize + ' ' + style.fontFamily;
    const available =
      input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return (
      parseFloat(style.fontSize) >= 24 && context.measureText(input.placeholder).width <= available
    );
  });
  expect(fits).toBe(true);
}

for (const width of [320, 390]) {
  test.describe('Polish salon at ' + width + ' px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });

    test('contact hint fits and language options are centered', async ({ page }) => {
      await page.goto(app.url);
      await enlargeText(page);
      await expectHint(
        page.getByRole('textbox', { name: pl.signIn.contact }),
        pl.fieldHints.contact,
      );
      await page.getByRole('button', { name: pl.language + ': Polski' }).click();
      const options = page.getByRole('group', { name: pl.language }).getByRole('button');
      await expect(options).toHaveCount(LOCALES.length);
      for (const option of await options.all()) await expectCentered(option);
    });

    test('search and invitation hints fit and role choices are centered', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(/\/org\/(members|invitations)$/, (route) => route.fulfill({ json: [] }));
      await page.route('**' + auditBase + '/services', (route) =>
        route.fulfill({
          json: [
            {
              id: 'cut',
              name: 'Strzyżenie',
              active: true,
              staffIds: [],
              priceGrosze: 4000,
              durationMinutes: 30,
              categoryId: null,
              sortOrder: 0,
              version: 1,
            },
          ],
        }),
      );
      await page.route('**' + auditBase + '/service-categories', (route) =>
        route.fulfill({ json: [] }),
      );
      await page.route('**' + auditBase + '/staff-prices', (route) =>
        route.fulfill({ json: { prices: [], durations: [] } }),
      );
      await page.goto(app.url);
      await openBusinessMenu(page, pl.services.open);
      await enlargeText(page);
      await expectHint(
        page.getByRole('textbox', { name: pl.navigation.searchServices }),
        pl.fieldHints.search,
      );
      await page.getByRole('button', { name: pl.services.back, exact: true }).click();
      await openBusinessMenu(page, pl.businessMenu.teamAndHours);
      await page.getByRole('button', { name: pl.team.newPerson }).click();
      await expectHint(page.getByRole('textbox', { name: pl.team.email }), pl.fieldHints.email);
      for (const role of [pl.team.roles.staff, pl.team.roles.manager]) {
        await expectCentered(page.getByRole('button', { name: role, exact: true }));
      }
    });
  });
}
