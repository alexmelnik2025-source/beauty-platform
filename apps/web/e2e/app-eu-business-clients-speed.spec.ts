import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe('Klienci ' + width, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, locale: 'pl-PL' });
    test('search once, show the name while loading and reuse the unchanged card', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const org = '**/v1/organizations/org';
      const client = {
        id: 'eu',
        name: 'Anna Nowak',
        tags: [],
        note: null,
        phone: '+48600100200',
        version: 1,
      };
      const terms: string[] = [];
      let details = 0,
        accounts = 0;
      await page.route(org + '/customers?*', (route) => {
        const term = new URL(route.request().url()).searchParams.get('search') ?? '';
        terms.push(term);
        return route.fulfill({ json: term === 'Anna' ? [client] : [] });
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(org + '/customers/eu', async (route) => {
        details++;
        await gate;
        await route.fulfill({
          json: { ...client, summary: {}, visits: [], products: { purchases: [], totals: [] } },
        });
      });
      await page.route(org + '/loyalty/accounts/eu', (route) => {
        accounts++;
        return route.fulfill({ json: { balance: 0, coupons: [], transactions: [] } });
      });
      await page.goto(preview());
      const c = pl.clients;
      await page.getByRole('tab', { name: c.open, exact: true }).click();
      await expect(page.getByText(c.emptyHint)).toBeVisible();
      await page.getByRole('textbox', { name: c.search }).pressSequentially('Anna');
      const row = page.getByRole('button', { name: c.card + ': ' + client.name, exact: true });
      await row.click();
      await expect.poll(() => accounts).toBe(1);
      const name = page.getByRole('heading', { name: client.name });
      await expect(name).toBeVisible();
      release();
      const ready = page.getByRole('button', { name: '🎂 ' + c.birthdayAdd });
      await expect(ready).toBeVisible();
      await page.getByRole('button', { name: c.back, exact: true }).click();
      await row.click();
      await expect(ready).toBeVisible();
      expect(terms).toEqual(['', 'Anna']);
      expect([details, accounts]).toEqual([1, 1]);

      await page.getByRole('button', { name: c.back, exact: true }).click();
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 5000));
      await page.getByRole('textbox', { name: c.search }).fill('Anna N');
      await page.getByRole('switch', { name: c.newcomers }).click();
      await page.clock.runFor(350);
      await expect(page.getByText(c.searchHint)).toBeVisible();
      expect(terms).toEqual(['', 'Anna', 'Anna N']);
    });
  });
}
