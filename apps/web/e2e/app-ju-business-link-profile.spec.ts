import { openImport } from './product-import';
import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 1280]) {
  test.describe(`JU at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true });
    test('an empty Base response can be retried', async ({ page }) => {
      await installAuditSession(page, 'owner');
      let reads = 0;
      await page.route('**' + auditBase + '/shop/integrations/base', (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: ++reads === 1 ? 'null' : '{"connected":false}',
        }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: pl.navigation.shopSettingsTab, exact: true }).click();
      await openImport(page, 'pl');
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const retry = page.getByRole('button', { name: `${pl.day.refresh}: ${pl.shop.base.title}` });
      await expect(retry).toBeVisible();
      const bounds = await retry.boundingBox();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      await retry.click();
      await expect(
        page.getByRole('heading', { name: pl.shop.base.title }),
      ).toHaveAccessibleDescription(DICTIONARIES.pl.shop.base.off);
      expect(reads).toBe(2);
    });

    test('the QR fits and a denied clipboard write can be retried', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        let denied = true;
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (url: string) => {
              if (denied) {
                denied = false;
                throw new Error('Permission denied');
              }
              sessionStorage.setItem('copied', url);
            },
          },
        });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, pl.bookingLink.title);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page.getByRole('button', { name: pl.navigation.more, exact: true }).click();
      const qr = page.getByTestId('salon-qr');
      await expect.poll(async () => (await qr.boundingBox())?.width ?? 0).toBeGreaterThan(0);
      const box = (await qr.boundingBox())!;
      expect(box.width).toBe(box.height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      const share = page.getByRole('button', {
        name: pl.bookingLink.share + ': Studio DR',
        exact: true,
      });
      await share.click();
      await expect(page.getByRole('status')).toHaveText(pl.bookingLink.failed);
      await share.click();
      await expect(page.getByRole('status')).toHaveText(pl.bookingLink.copied);
      expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toMatch(
        /\/pl\/b\/studio-dr$/,
      );
    });
  });
}

for (const width of [320, 390]) {
  test.describe(`QF at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true });
    test('keeps the short link selectable when copying fails', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async () => {
              throw new Error('Denied');
            },
          },
        }),
      );
      await page.goto(app.url);
      await openBusinessMenu(page, pl.bookingLink.title);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const link = page.getByText(/^https?:.*\/s\/studio-dr$/);
      await expectAuditTextFits(link);
      const more = page.getByRole('button', { name: pl.navigation.more, exact: true });
      const copy = page.getByRole('button', { name: 'Kopiuj', exact: true });
      const share = page.getByRole('button', {
        name: pl.businessMenu.share + ': Studio DR',
        exact: true,
      });
      for (const action of [copy, share, more]) {
        const box = await action.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
      }
      await copy.click();
      await expectAuditTextFits(page.getByText('Zaznacz link powyżej i skopiuj go ręcznie.'));
      await expect(link).toHaveCSS('user-select', 'text');
      const full = page.getByText(/\/pl\/b\/studio-dr$/);
      await expect(full).toBeHidden();
      await more.click();
      await expect(full).toBeVisible();
      await more.click();
      await expect(full).toBeHidden();
    });
  });
}

test('returning to the first salon reads changed setup steps', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const locations = '/v1/organizations/org/locations';
  await page.route('**' + locations, (route) =>
    route.fulfill({
      json: [
        { id: 'loc', name: 'Studio A', city: 'Kraków', currency: 'PLN' },
        { id: 'second', name: 'Studio B', city: 'Gdańsk', currency: 'PLN' },
      ],
    }),
  );
  let available = false;
  await page.route('**' + auditBase + '/services', (route) =>
    route.fulfill({ json: available ? [{ id: 'cut', active: true }] : [] }),
  );
  await page.goto(app.url);
  const choice = (name: string) => page.getByRole('button', { name, exact: true });
  const card = page.getByRole('group', { name: pl.setup.title });
  const expand = card.getByRole('button', { name: pl.navigation.more + ': ' + pl.setup.title });
  await choice('Studio A').click();
  await expand.click();
  await expect(card.getByRole('checkbox')).toHaveCount(0);
  await openBusinessMenu(page, pl.changeSalon);
  await choice('Studio B').click();
  await openBusinessMenu(page, pl.changeSalon);
  available = true;
  await choice('Studio A').click();
  await expand.click();
  await expect(
    card.getByRole('checkbox', { name: new RegExp(pl.setup.steps.services) }),
  ).toBeChecked();
});

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('opens the localized booking link and sends it to the browser share sheet', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'owner');
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'share', {
          value: async (data: ShareData) => sessionStorage.setItem('shared', data.url!),
        }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: t.bookingLink.title, exact: true }).click();
      await expect(
        page.getByRole('heading', { name: t.bookingLink.title, exact: true }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: t.businessMenu.share + ': Studio DR', exact: true })
        .click();
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem('shared')))
        .toMatch(/\/s\/studio-dr$/);
    });
  });
}
