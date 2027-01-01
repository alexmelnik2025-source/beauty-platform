import { expect, test, type Locator } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { auditBase, expectAuditTextFits, useAuditPreview } from './audit-business';
import { counterSalon } from './counter-sale-fixture';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

async function checkTarget(control: Locator) {
  await expectAuditTextFits(control);
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
}

for (const role of ['owner', 'staff'] as const) {
  test(`${role} shop at 200% text has named controls and an empty catalogue`, async ({ page }) => {
    await counterSalon(page, role);
    const staff = role === 'staff';
    const path = staff ? '/counter-sales/products' : '/products';
    await page.route('**' + auditBase + path, (route) =>
      route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
    );
    await page.goto(url());
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    await tab(staff ? pl.navigation.more : pl.shop.open).click();
    if (staff) await button(pl.shop.open).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await checkTarget(button(staff ? counterSaleWords.pl.title : simpleShopWords.pl.sell));
    if (staff) await checkTarget(button(pl.shop.back));
    else {
      await checkTarget(button(simpleShopWords.pl.hand));
      await checkTarget(button(simpleShopWords.pl.settings));
    }
    await expectAuditTextFits(
      page.getByText(staff ? counterSaleWords.pl.noProducts : pl.products.empty, { exact: true }),
    );
  });
}
