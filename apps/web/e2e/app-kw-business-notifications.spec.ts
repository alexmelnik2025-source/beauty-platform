import { expect, test } from '@playwright/test';
import { openMessageRow } from './message-row';
import { pl } from '../../mobile-business/src/locales/pl';
import { uk } from '../../mobile-business/src/locales/uk';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const [locale, t] of Object.entries({ pl, uk })) {
  for (const width of [320, 1280]) {
    test.describe(locale + ' ' + width, () => {
      test.use({ locale, viewport: { width, height: 844 } });
      test('edits notification timing and previews all five emails', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const m = t.messages;
        const previews: unknown[] = [];
        await page.route('**' + auditBase + '/notification-preview', async (route) => {
          expect(route.request().method()).toBe('POST');
          const body = route.request().postDataJSON();
          previews.push(body);
          await route.fulfill({
            json: { subject: 'Subject ' + body.kind, text: 'Letter ' + body.kind },
          });
        });
        const writes: unknown[] = [];
        await page.route('**' + auditBase, async (route) => {
          if (route.request().method() === 'GET') return route.fallback();
          const body = route.request().postDataJSON();
          writes.push(body);
          if (writes.length === 1)
            return route.fulfill({
              status: 400,
              json: {
                error: {
                  code: 'VALIDATION_ERROR',
                  message: 'Invalid value',
                  details: [{ path: 'birthdayValidityDays', message: 'Invalid' }],
                },
              },
            });
          return route.fulfill({
            json: { ...body, reminderHoursBefore: 24, waitlistHoldMinutes: 0, version: 2 },
          });
        });
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await page.getByRole('button', { name: m.open, exact: true }).click();
        const heading = page.getByRole('heading', { name: m.title });
        await expect(heading).toBeVisible();
        const font = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await font();
        await page.evaluate(() => {
          for (const sheet of document.styleSheets)
            for (const rule of sheet.cssRules) {
              if (!(rule instanceof CSSStyleRule)) continue;
              for (const prop of ['font-size', 'line-height']) {
                const value = rule.style.getPropertyValue(prop);
                if (value.endsWith('px'))
                  rule.style.setProperty(prop, parseFloat(value) * 1.3 + 'px');
              }
            }
        });
        expect(await font()).toBeCloseTo(original * 1.3, 1);
        await openMessageRow(page, m.birthday);
        await page.getByRole('switch', { name: m.birthday, exact: true }).check();
        await openMessageRow(page, m.winback);
        await page.getByRole('switch', { name: m.winback, exact: true }).check();
        await openMessageRow(page, m.daysReminder);
        await page.getByLabel(m.reminderDaysBefore, { exact: true }).fill('30');
        await openMessageRow(page, m.winback);
        await page.getByLabel(m.winbackText, { exact: true }).fill('Zapraszamy!');
        const kinds = [
          ['days', m.daysReminder],
          ['hours', m.reminder],
          ['rebook', m.rebook],
          ['birthday', m.birthday],
          ['winback', m.winback],
        ] as const;
        for (const [kind, label] of kinds) {
          await openMessageRow(page, label);
          const preview = page.getByRole('button', {
            name: m.preview + ' — ' + label,
            exact: true,
          });
          await preview.evaluate((el) => {
            (el as HTMLElement).click();
            (el as HTMLElement).click();
          });
          await expect(page.getByRole('heading', { name: 'Subject ' + kind })).toBeVisible();
          await expect(page.getByText('Letter ' + kind)).toBeVisible();
          await page.getByRole('button', { name: t.visit.close }).click();
        }
        expect(previews).toEqual([
          { kind: 'days' },
          { kind: 'hours' },
          { kind: 'rebook', salonText: '' },
          { kind: 'birthday' },
          { kind: 'winback', salonText: 'Zapraszamy!' },
        ]);
        const save = page.getByRole('button', { name: m.save, exact: true });
        await save.click();
        await expect(page.getByLabel(m.birthdayValidityDays, { exact: true })).toHaveAttribute(
          'aria-invalid',
          'true',
        );
        await page.getByLabel(m.birthdayValidityDays, { exact: true }).fill('45');
        await save.evaluate((el) => {
          (el as HTMLElement).click();
          (el as HTMLElement).click();
        });
        await expect(page.getByRole('status')).toHaveText(m.saved);
        expect(writes).toHaveLength(2);
        expect(writes[1]).toEqual({
          version: 1,
          reminderDaysBefore: 30,
          birthdayEnabled: true,
          birthdayValidityDays: 45,
          winbackEnabled: true,
          winbackText: 'Zapraszamy!',
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      });
    });
  }
}
