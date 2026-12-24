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
      const requests: string[] = [];
      await page.route('**' + auditBase + '/notification-preview', async (route) => {
        const { kind } = route.request().postDataJSON();
        requests.push(kind);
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
      await expect(page.getByRole('switch')).toHaveCount(5);
      for (const group of [m.before, m.returnGroup, m.waitlist])
        await expect(page.getByText(group, { exact: true })).toBeVisible();
      await expect(button(m.save)).toHaveCount(0);
      await expect(button('ⓘ — ' + m.title)).toHaveCount(0);
      await expect(page.getByText(m.hint)).toHaveCount(0);
      await button(m.daysReminder + ' — 3 dni przed').click();
      await expect(page.getByText('Treść przypomnienia')).toBeVisible();
      await button('7').click();
      await button(pl.visit.close).click();
      await expect(button(m.daysReminder + ' — 3 dni przed')).toBeVisible();
      const original = button(m.reminder + ' — 24 godz. przed');
      await original.click();
      await expect(page.getByText(m.dayQuestion)).toHaveCount(0);
      await button('6 godz. przed').click();
      await expect(button('6 godz. przed')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('Treść przypomnienia')).toBeVisible();
      expect(requests).toEqual(['days', 'hours']);
      await expect(original).toBeVisible();
      await button(m.save).click();
      await expect(page.getByRole('status')).toHaveText(m.saved);
      const saved = button(m.reminder + ' — 6 godz. przed');
      await expect(saved).toHaveAttribute('aria-expanded', 'false');
      await saved.click();
      await expect(button('6 godz. przed')).toHaveAttribute('aria-pressed', 'true');
      await button(pl.visit.close).click();
      const birthday = page.getByRole('switch', { name: m.birthday });
      await birthday.click();
      await button('15%').click();
      await button('14').click();
      await expect(page.getByText(/15%.*14 dni/)).toBeVisible();
      await button(pl.visit.close).click();
      await expect(birthday).not.toBeChecked();
      await expect(button(m.birthday + ' — ' + m.reminderNone)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });
  });
}
