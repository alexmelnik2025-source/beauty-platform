import { seedBusinessLocale } from './business-locale';
import { expect, test } from '@playwright/test';
import { openMessageRow } from './message-row';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const base = '**/v1/organizations/gl/locations';
const location = {
  id: 'salon',
  name: 'Salon GL',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 30,
  rebookReminderText: null,
  version: 1,
};
const review = {
  id: 'one',
  rating: 4,
  text: 'Excellent'.repeat(30),
  staffName: 'Ewa',
  customerName: 'Anna'.repeat(20),
  serviceName: 'Haircut',
  visitStartAt: '2026-11-18T10:00:00Z',
  reply: null,
};

for (const [locale, t] of [
  ['pl', pl],
  ['en', en],
] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true });
    test('keeps pasted values intact and follows the cursor through overlapping pages', async ({
      page,
    }) => {
      await seedBusinessLocale(page);
      await page.addInitScript(() =>
        localStorage.setItem('beauty.business.refreshToken', 'gl-session'),
      );
      await page.route('**/v1/**', (route) => route.abort());
      await page.route('**/v1/auth/refresh', (route) =>
        route.fulfill({ json: { accessToken: 'access', refreshToken: 'gl-session' } }),
      );
      await page.route('**/v1/me', (route) =>
        route.fulfill({
          json: {
            user: { id: 'owner' },
            organizations: [{ id: 'gl', name: 'Salon GL', role: 'owner' }],
          },
        }),
      );
      await page.route(base, (route) => route.fulfill({ json: [location] }));
      await page.route(base + '/salon', (route) => route.fulfill({ json: location }));
      await page.route(base + '/salon/review-settings', (route) =>
        route.fulfill({ json: { enabled: true, requestHours: 3, version: 1 } }),
      );
      const queries: string[] = [];
      const list = {
        enabled: true,
        count: 2,
        average: 4,
        stars: [0, 0, 0, 2, 0],
        unanswered: 0,
        staff: [
          { staffId: 'ewa', displayName: 'Ewa', count: 2, average: 4 },
          { staffId: 'jan', displayName: 'Jan', count: 0, average: null },
        ],
        services: [],
      };
      await page.route(base + '/salon/reviews*', (route) => {
        const query = new URL(route.request().url()).search;
        queries.push(query);
        if (query === '?staffId=jan') {
          return route.fulfill({
            json: { ...list, count: 0, average: null, staff: [], items: [], nextBefore: null },
          });
        }
        return route.fulfill({
          json: {
            ...list,
            items: query ? [review, { ...review, id: 'two', text: 'Second' }] : [review, review],
            nextBefore: query ? null : 'one',
          },
        });
      });
      const writes: string[] = [];
      await page.route(base + '/salon/reviews/one/reply', (route) => {
        writes.push(route.request().postDataJSON().text);
        return route.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } });
      });
      await page.goto(app.url);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.navigation.more }).click();
      await button(t.reviews.open).click();
      const title = page.getByRole('heading', { name: t.reviews.title, exact: true });
      const fontSize = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
      const first = page.getByText(review.text, { exact: true });
      await expect(first).toHaveCount(1);
      await button(t.reviews.more).click();
      await expect(page.getByText('Second', { exact: true })).toBeVisible();
      await expect(first).toHaveCount(1);
      expect(queries).toEqual(['', '?before=one']);
      await button(t.reviews.options).click();
      await page.getByRole('button', { name: 'Jan (0)', exact: true }).click();
      await expect(page.getByText(t.reviews.none, { exact: true })).toBeVisible();
      await button(t.reviews.everyone).click();
      await expect(page.getByText('Second', { exact: true })).toBeVisible();
      expect(queries).toEqual(['', '?before=one', '?staffId=jan']);
      const row = page.getByRole('group').filter({ has: first });
      await row.getByRole('button', { name: t.reviews.reply, exact: true }).click();
      const field = row.getByRole('textbox', { name: t.reviews.replyLabel });
      const draft = 'A'.repeat(1001);
      await field.fill(draft);
      await button(t.reviews.replySave).click();
      await expect(field).toHaveValue(draft);
      await expect(field).toHaveAccessibleDescription('! 1001 / 1000');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(writes).toEqual([]);
      const valid = draft.slice(1);
      await field.fill(valid);
      await button(t.reviews.replySave).click();
      await expect(field).toHaveAccessibleDescription('! ' + t.error.generic);
      await expect(field).toHaveValue(valid);
      expect(writes).toEqual([valid]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await button(t.reviews.back).click();
      await button(t.messages.open).click();
      await openMessageRow(page, t.messages.rebook);
      const days = page.getByRole('textbox', { name: t.messages.rebookDays });
      await page.getByRole('button', { name: t.messages.other, exact: true }).click();
      await days.fill('1000');
      await button(t.messages.save).click();
      await expect(days).toHaveValue('1000');
      await expect(days).toHaveAccessibleDescription('! ' + t.messages.badDays);
    });
  });
}
