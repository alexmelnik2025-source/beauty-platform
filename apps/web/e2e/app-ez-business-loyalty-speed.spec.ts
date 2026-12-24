import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe('Loyalty ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('loads sections together and reuses the saved selection on return', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.goto(preview());
      await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
      const reads: string[] = [];
      const program = { enabled: true, version: 1, cashbackPercent: 5, earnRules: [] };
      const responses: Record<string, unknown> = {
        program,
        transactions: [],
        tiers: { basis: 'visits', periodDays: 365, tiers: [] },
        'bonus-rules': { rules: [] },
      };
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**' + auditBase + '/services', (route) =>
        route.fulfill({
          json: Array.from({ length: 80 }, (_, i) => ({
            id: String(i),
            name: 'Usługa ' + i,
            active: true,
          })),
        }),
      );
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({ json: { products: [] } }),
      );
      await page.route('**/v1/organizations/org/loyalty/**', async (route) => {
        const req = route.request();
        const key = new URL(req.url()).pathname.split('/').pop()!;
        if (req.method() === 'PUT')
          return route.fulfill({ json: { ...program, ...req.postDataJSON(), version: 2 } });
        reads.push(key);
        if (key === 'program') await gate;
        await route.fulfill({ json: responses[key] });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await openBusinessMenu(page, pl.loyalty.open);
      await expect
        .poll(() => reads.slice().sort(), { timeout: 5000 })
        .toEqual(Object.keys(responses).sort());
      release();
      await button(pl.services.title).click();
      const service = page.getByRole('checkbox', { name: 'Usługa 79', exact: true });
      await service.check();
      await button(loyaltyWords.pl.save).click();
      await expect(page.getByRole('status')).toHaveText(pl.loyalty.rulesSaved);
      await button(pl.loyalty.back).click();
      await openBusinessMenu(page, pl.loyalty.open);
      await button(pl.services.title).click();
      await expect(service).toBeChecked();
      expect(reads.slice().sort()).toEqual(Object.keys(responses).sort());
    });
  });
}
