import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('previews the selected reminder and shows its saved timing in the row', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const m = pl.messages;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const preview = (title: string) => button(m.preview + ' — ' + title);
      await page.route('**' + auditBase + '/notification-preview', async (route) => {
        expect(route.request().postDataJSON()).toEqual({ kind: 'hours' });
        await route.fulfill({ json: { subject: 'Wizyta', text: 'Treść przypomnienia' } });
      });
      await page.route('**' + auditBase, async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        expect(route.request().postDataJSON()).toEqual({ version: 1, reminderHoursBefore: 6 });
        await route.fulfill({
          json: {
            version: 2,
            reminderHoursBefore: 6,
            waitlistHoldMinutes: 0,
            rebookReminderDays: 0,
          },
        });
      });
      await page.goto(url());
      await openBusinessMenu(page, m.open);
      const heading = page.getByRole('heading', { name: m.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const originalSize = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(originalSize * 1.3, 1);
      await expect(page.getByRole('switch')).toHaveCount(0);
      await expect(page.getByText(m.hint)).toHaveCount(0);
      await button('ⓘ — ' + m.title).click();
      await expect(page.getByText(m.hint)).toBeVisible();
      await button(m.daysReminder + ' — 3 dni').click();
      await expect(preview(m.daysReminder)).toBeVisible();
      const original = button(m.reminder + ' — 24 godz. przed');
      await original.click();
      await expect(preview(m.daysReminder)).toHaveCount(0);
      await button('6 godz. przed').click();
      await preview(m.reminder).click();
      await expect(page.getByText(m.reminder + ' — 6 godz. przed', { exact: true })).toBeVisible();
      await expect(page.getByText('Treść przypomnienia')).toBeVisible();
      await button(pl.visit.close).click();
      await expect(original).toBeVisible();
      await button(m.save).click();
      await expect(page.getByRole('status')).toHaveText(m.saved);
      const saved = button(m.reminder + ' — 6 godz. przed');
      await saved.click();
      await expect(saved).toHaveAttribute('aria-expanded', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });
  });
}
