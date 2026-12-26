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
            json: {
              ...body,
              reminderHoursBefore: 24,
              waitlistHoldMinutes: 0,
              version: writes.length,
            },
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
        const save = page.getByRole('button', { name: m.save, exact: true });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('switch', { name: m.birthday, exact: true }).click();
        await expect(page.getByText(/10% .*30/)).toBeVisible();
        await save.click();
        const validity = page.getByRole('textbox', { name: m.birthdayValidityDays });
        await expect(validity).toHaveAttribute('aria-invalid', 'true');
        await validity.fill('45');
        await expect(page.getByText(/10% .*45/)).toBeVisible();
        await save.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
        await expect(page.getByRole('status')).toHaveText(m.saved);
        expect(writes).toEqual([
          // Both switch the gift on (the first was refused), so both carry the timing the sheet
          // preselected for a salon that never sent it: 7 days before.
          { version: 1, birthdayEnabled: true, birthdaySendDaysBefore: 7 },
          {
            version: 1,
            birthdayEnabled: true,
            birthdayValidityDays: 45,
            birthdaySendDaysBefore: 7,
          },
        ]);
        for (const [kind, label] of [
          ['days', m.daysReminder],
          ['hours', m.reminder],
          ['rebook', m.rebook],
          ['winback', m.winback],
        ] as const) {
          await openMessageRow(page, label);
          if (kind === 'days') {
            await button(m.other).click();
            await page.getByRole('textbox', { name: m.reminderDaysBefore }).fill('30');
          }
          await expect(page.getByRole('heading', { name: 'Subject ' + kind })).toBeVisible();
          await expect(page.getByText('Letter ' + kind)).toBeVisible();
          if (kind === 'winback') {
            await page.getByLabel(m.winbackText, { exact: true }).fill('Zapraszamy!');
            await expect.poll(() => previews.at(-1)).toEqual({ kind, salonText: 'Zapraszamy!' });
          }
          if (kind === 'days' || kind === 'winback') {
            await save.click();
            await expect(page.getByRole('status')).toHaveText(m.saved);
          } else await button(t.visit.close).click();
        }
        expect(previews).toEqual([
          { kind: 'days' },
          { kind: 'hours' },
          { kind: 'rebook', salonText: '' },
          { kind: 'winback', salonText: '' },
          { kind: 'winback', salonText: 'Zapraszamy!' },
        ]);
        expect(writes.slice(2)).toEqual([
          { version: 2, reminderDaysBefore: 30 },
          { version: 3, winbackEnabled: true, winbackText: 'Zapraszamy!' },
        ]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      });
    });
  }
}
