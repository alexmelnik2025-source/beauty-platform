import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyInfo } from '../../mobile-business/src/locales/loyaltyInfo';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL' });
const preview = useAuditPreview();
const l = pl.loyalty;

for (const width of [320, 390]) {
  test(`loyalty keeps the current rule visible and saves an existing tier at ${width}px, 130% text`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await installAuditSession(page, 'owner');
    const base = '**/v1/organizations/org/loyalty';
    await page.route(base + '/program', (route) =>
      route.fulfill({ json: { enabled: true, cashbackPercent: 7, earnRules: [], version: 1 } }),
    );
    await page.route(base + '/transactions?*', (route) => route.fulfill({ json: [] }));
    await page.route('**' + auditBase + '/products', (route) =>
      route.fulfill({ json: { products: [] } }),
    );
    let discount = 5;
    await page.route(base + '/tiers', (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        expect(body).toEqual({
          basis: 'visits',
          periodDays: 365,
          tiers: [{ name: 'Silver', threshold: 5, discountPercent: 8 }],
        });
        discount = body.tiers[0].discountPercent;
      }
      return route.fulfill({
        json: {
          basis: 'visits',
          periodDays: 365,
          tiers: [{ id: 'silver', name: 'Silver', threshold: 5, discountPercent: discount }],
        },
      });
    });
    await page.goto(preview());
    await openBusinessMenu(page, l.open);
    const heading = page.getByRole('heading', { name: l.title, exact: true });
    const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await size()).toBeCloseTo(original * 1.3, 1);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await expect(button(l.on)).toBeInViewport();
    const rate = page.getByLabel(l.cashback, { exact: true });
    await expect(rate).toBeInViewport();
    await expect(rate).toHaveValue('7');
    await expect(page.getByText(l.noHistory)).toHaveCount(0);
    await expect(page.getByRole('button', { name: new RegExp(l.history) })).toHaveCount(0);
    for (const label of [l.tiers, l.bonusRules, l.earn, l.moreSettings])
      await expect(button(label + ' ▸')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText(l.tiersHint)).toBeHidden();
    await button(loyaltyInfo.pl).click();
    await expect(page.getByText(l.tiersHint)).toBeVisible();
    await button(loyaltyInfo.pl).click();
    await button(l.tiers + ' ▸').click();
    await expect(page.getByText('Silver · od 5 wizyt · −5%')).toBeVisible();
    await button(l.tiersChange).click();
    await page.getByLabel('Rabat % (poziom 1)').fill('8');
    await button(l.tiersSave).click();
    await expect(page.getByText(l.tiersSaved)).toBeVisible();
    await button(l.tiers + ' ▾').click();
    await button(l.tiers + ' ▸').click();
    await expect(page.getByText('Silver · od 5 wizyt · −8%')).toBeVisible();
  });
}
