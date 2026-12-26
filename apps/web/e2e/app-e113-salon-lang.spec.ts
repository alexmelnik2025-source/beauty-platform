import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { uk } from '../../mobile-business/src/locales/uk';
import { ru } from '../../mobile-business/src/locales/ru';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const path = '**/v1/organizations/org/loyalty/';
for (const locale of ['uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true });
    test('owner reads a one-visit tier and the 21-day return bonus at 200%', async ({ page }) => {
      const t = { uk, ru }[locale];
      const l = t.loyalty;
      await installAuditSession(page, 'owner');
      const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
      await reply('**' + auditBase + '/services', []);
      await reply('**' + auditBase + '/products', { products: [] });
      await reply(path + 'program', {
        enabled: true,
        version: 1,
        cashbackPercent: 3,
        earnRules: [],
      });
      await reply(path + 'transactions?*', []);
      await reply(path + 'tiers', {
        basis: 'visits',
        periodDays: 365,
        tiers: [{ name: 'VIP', threshold: 1, discountPercent: 5, id: 'vip' }],
      });
      await reply(path + 'bonus-rules', {
        rules: [
          {
            id: 'b',
            name: 'VIP',
            multiplier: 2,
            extraPoints: 0,
            withinDays: 21,
            staff: [],
            weekdays: [],
          },
        ],
      });
      await openAuditSalon(page, preview());
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await click(l.open);
      const heading = page.getByRole('heading', { name: l.title, exact: true });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(normal * 2, 1);
      await click(l.tiers);
      const row = page.getByRole('button', { name: /^VIP ·/ });
      await expectAuditTextFits(row);
      await expect(row).toContainText(locale === 'uk' ? 'Візитів: від 1' : 'Визитов: от 1');
      await click('‹ ' + l.title);
      await click(loyaltyWords[locale].promos);
      await expect(page.getByText('VIP', { exact: true })).toBeVisible();
      await expectAuditTextFits(
        page.getByText(
          locale === 'uk'
            ? 'якщо повертається протягом 21 дн.'
            : 'если возвращается в течение 21 дн.',
        ),
      );
    });
  });
}
