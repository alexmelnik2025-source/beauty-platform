import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const appUrl = useAuditPreview();
test.use({ isMobile: true, locale: 'pl-PL' });

for (const width of [320, 390]) {
  test(`only shipping settings are editable and survive reopening at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await installAuditSession(page, 'owner');
    let location = {
      shopReservationDays: 7,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1000,
      freeShippingFromGrosze: 5000,
      version: 1,
    };
    const writes: unknown[] = [];
    await page.route('**' + auditBase, (route) => {
      if (route.request().method() === 'PATCH') {
        const update = route.request().postDataJSON();
        writes.push(update);
        location = { ...location, ...update, version: location.version + 1 };
      }
      return route.fulfill({ json: location });
    });
    const open = async () => {
      await page.goto(appUrl());
      await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: pl.navigation.shopSettingsTab, exact: true }).click();
      const heading = page.getByRole('heading', { name: pl.shop.title, exact: true });
      await expect(heading).toBeVisible();
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
    };
    await open();
    const days = page.getByRole('textbox', { name: pl.businessMenu.reservationDays });
    const shipping = page.getByRole('button', { name: pl.shipping.title, exact: true });
    const price = page.getByRole('textbox', { name: /Cena dostawy/ });
    const threshold = page.getByRole('textbox', { name: /Darmowa dostawa od/ });
    const save = page.getByRole('button', { name: pl.shipping.save });
    await expect(page.getByRole('heading', { name: pl.businessMenu.shopSettings })).toHaveCount(0);
    await expect(shipping).toHaveAttribute('aria-expanded', 'true');
    await shipping.click();
    await expect(shipping).toHaveAttribute('aria-expanded', 'false');
    await expect(price).toBeHidden();
    await expect(days).toHaveCount(0);
    await shipping.click();
    await expectAuditTextFits(shipping);
    await price.fill('-1');
    await save.click();
    await expect(price).toHaveAccessibleDescription('! ' + pl.shipping.invalidAmount);
    await expect(shipping).toHaveAttribute('aria-expanded', 'true');
    await price.fill('12,50');
    await threshold.fill('75');
    await save.click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes).toEqual([
      {
        version: 1,
        shopFulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1250,
        freeShippingFromGrosze: 7500,
        shippingNote: null,
      },
    ]);
    await open();
    await expect(days).toHaveCount(0);
    expect(location.shopReservationDays).toBe(7);
    await expect(shipping).toHaveAttribute('aria-expanded', 'true');
    await expect(price).toHaveValue('12,50');
    await expect(threshold).toHaveValue('75');

    await price.fill('13');
    await shipping.click();
    await expect(price).toBeHidden();
    await page.route('**' + auditBase, (route) => route.abort('failed'), { times: 1 });
    await save.click();
    await expect(shipping).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await expect(price).toHaveValue('13');
    await price.fill('14');
    await expect(price).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
