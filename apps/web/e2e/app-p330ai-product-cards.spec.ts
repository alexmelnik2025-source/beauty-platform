import { expect, test } from '@playwright/test';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

test('Market keeps the full accessible title and reads the current price and the 30-day minimum at 320px and 200%', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    await page.setViewportSize({ width: 320, height: 844 });
    const salon = { name: 'Studio AI', slug: 'studio-ai' };
    const name = 'Balsam ' + 'ProfessionalExtraStrong'.repeat(6);
    const product = {
      id: 'balm',
      name,
      brand: 'Studio',
      category: 'beard',
      photoId: null,
      available: true,
      priceGrosze: 2500,
      compareAtPriceGrosze: 3500,
      lowestPrice30dGrosze: 3100,
    };
    await page.route('**/v1/**', (r) => r.fulfill({ json: {} }));
    await recentMarketSalons(page, salon);
    await page.route('**/v1/public/locations/studio-ai/products', (r) =>
      r.fulfill({
        json: salonStock([
          product,
          { ...product, id: 'soap', name: 'Mydło', lowestPrice30dGrosze: undefined },
        ]),
      }),
    );
    await page.goto(app.url);
    await page.getByRole('tab', { name: 'Market', exact: true }).click();
    const card = page.getByRole('button', { name: new RegExp('^' + name + ', Studio, 25 zł') });
    const title = card.getByText(name, { exact: true });
    await expect(title).toBeVisible();
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(property);
            if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
          }
        }
    });
    await expect(title).toHaveCSS('font-size', '32px');
    await expect(title).toHaveCSS('-webkit-line-clamp', '2');
    await expect(card.getByRole('img')).toHaveCount(0);
    const old = card.getByText('35 zł', { exact: true });
    await expect(old).toBeVisible();
    const reference = 'Najniższa cena z 30 dni przed obniżką · 31 zł';
    await expect(card.getByText(reference)).toBeVisible();
    await expect(card).toHaveAccessibleName(/Najniższa cena z 30 dni przed obniżką · 31 zł/);
    const soap = page.getByRole('button', { name: /^Mydło,/ });
    await expect(soap).toBeVisible();
    await expect(soap).not.toContainText('35 zł');
    await expect(soap).not.toContainText('Najniższa');
    expect((await old.boundingBox())!.y).toBeGreaterThanOrEqual(
      (await title.boundingBox())!.y + (await title.boundingBox())!.height - 1,
    );
    await card.dblclick();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(
      page
        .getByRole('heading', { name, exact: true })
        .locator('..')
        .getByText('35 zł', { exact: true }),
    ).toHaveCSS('text-decoration-line', 'line-through');
    const tree = await page.locator('body').ariaSnapshot();
    expect(tree).toContain('25 zł');
    expect(tree).toContain(reference);
    expect(tree).not.toContain('35 zł');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  } finally {
    app.server.close();
  }
});
