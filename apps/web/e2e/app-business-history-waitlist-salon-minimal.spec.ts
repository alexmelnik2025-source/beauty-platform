import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 740 }, locale: 'pl', isMobile: true });
    test('events, the empty waitlist and the next profile step at 130% text', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route('**/v1/organizations/org/audit-log*', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: 'one',
                action: 'service.created',
                entityName: 'Strzyżenie',
                actor: { name: 'Anna' },
                at: '2026-12-15T10:00:00Z',
              },
            ],
            next: null,
          },
        }),
      );
      await page.route('**' + auditBase + '/waitlist?*', (route) =>
        route.fulfill({ json: { items: [] } }),
      );
      await page.route('**' + auditBase + '/photos/profile', (route) =>
        route.fulfill({
          json: {
            cover: true,
            salon: false,
            description: false,
            address: true,
            hours: true,
            services: true,
            portraits: true,
            images: false,
            portfolio: false,
          },
        }),
      );
      await page.goto(preview());
      await openBusinessMenu(page, pl.history.open);
      const heading = page.getByRole('heading', { name: pl.history.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(normal * 1.3, 1);
      const event = page.getByRole('listitem', { name: /Strzyżenie.*Anna.*11:00/ });
      await expect(event).toBeInViewport();
      await expectAuditTextFits(event);
      const hint = page.getByText(pl.history.hint, { exact: true });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const info = button(pl.navigation.more + ': ' + pl.history.title);
      await expect(hint).toHaveCount(0);
      await info.click();
      await expectAuditTextFits(hint);
      await info.click();
      await expect(hint).toHaveCount(0);
      await button(pl.history.back).click();
      await button(pl.waitlist.title).click();
      const emptyWaitlist = page.getByRole('heading', { name: pl.waitlist.title, exact: true });
      await expect(emptyWaitlist).toHaveText(pl.waitlist.title + ' (0)');
      await expect(emptyWaitlist).toHaveAccessibleDescription('(0)');
      await expectAuditTextFits(emptyWaitlist);
      await expect(page.getByRole('heading', { name: pl.waitlist.title })).toHaveCount(1);
      await button(pl.shop.back).click();
      await button(pl.navigation.settings).click();
      const p = pl.salonProfile;
      await expectAuditTextFits(page.getByRole('heading', { name: p.title + ' · 56%' }));
      const steps = page.getByRole('button', { name: /^(do zrobienia|zrobione) · / });
      await expect(steps).toHaveCount(1);
      await expect(steps).toHaveAccessibleName(pl.setup.todoLabel + ' · ' + p.salon);
      const all = button('Wszystkie kroki');
      await all.click();
      await expect(steps).toHaveCount(9);
      await all.click();
      await expect(steps).toHaveCount(1);
      await all.click();
      await button(pl.setup.todoLabel + ' · ' + p.description).click();
      await expect(
        page.getByRole('heading', { name: pl.navigation.salonDetails, exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
