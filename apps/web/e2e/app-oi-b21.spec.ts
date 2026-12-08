import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
const l = pl.loyalty;
for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('shows cashback first and keeps the saved tier on return', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const path = '**/v1/organizations/org/loyalty';
      await page.route(path + '/program', (route) =>
        route.fulfill({ json: { enabled: true, cashbackPercent: 7, earnRules: [], version: 1 } }),
      );
      await page.route(path + '/transactions?*', (route) => route.fulfill({ json: [] }));
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({ json: { products: [] } }),
      );
      let tiers = [{ id: 'silver', name: 'Silver', threshold: 5, discountPercent: 5 }];
      await page.route(path + '/tiers', (route) => {
        if (route.request().method() === 'PUT') {
          const body = route.request().postDataJSON();
          expect(body.tiers).toMatchObject([{ name: 'Gold', threshold: 5, discountPercent: 5 }]);
          tiers = body.tiers;
        }
        return route.fulfill({ json: { basis: 'visits', periodDays: 365, tiers } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.goto(url());
      await openBusinessMenu(page, l.open);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await expectAuditTextFits(button(l.on));
      await expect(page.getByLabel(l.cashback)).toHaveValue('7');
      await expect(page.getByLabel(l.spendCap)).toHaveCount(0);
      await expect(button(l.history + ' ▸')).toHaveCount(0);
      await expect(page.getByText(l.noHistory)).toHaveCount(0);
      await expect(button(l.earn + ' ▸')).toHaveCount(0);
      await expect(page.getByText(/Silver ·/)).toHaveCount(0);
      await button(l.tiers + ' ▸').click();
      await expectAuditTextFits(page.getByText('Silver · od 5 wizyt · −5%'));
      await button(l.tiersChange).click();
      await page.getByLabel('Nazwa poziomu 1').fill('Gold');
      await button(l.tiersSave).click();
      await expect(page.getByText(l.tiersSaved)).toBeVisible();
      await button(l.back).click();
      await openBusinessMenu(page, l.open);
      await expect(button(l.tiers + ' ▸')).toHaveAttribute('aria-expanded', 'false');
      await button(l.tiers + ' ▸').click();
      await expectAuditTextFits(page.getByText('Gold · od 5 wizyt · −5%'));
    });
  });
}
