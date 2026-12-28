import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { openMessageRow } from './message-row';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import { uk } from '../../mobile-business/src/locales/uk';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const base = '**' + auditBase;
const review = {
  id: 'one',
  customerName: 'Maria',
  staffName: 'Jan',
  serviceName: 'Broda',
  visitStartAt: '2026-12-03T08:00:00Z',
  rating: 5,
  text: 'Super',
  updatedAt: '2026-12-03T12:00:00Z',
  repliedAt: null,
  reply: null,
};
const emptyReviews = {
  enabled: true,
  count: 0,
  average: null,
  stars: [],
  staff: [],
  services: [],
  unanswered: 0,
  nextBefore: null,
  items: [],
};
async function expectTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const width of [320, 1280]) {
  test.describe(String(width), () => {
    let page: Page;
    const routes = new Set<string>();
    async function mock(pattern: string, handler: (route: Route) => Promise<void>) {
      routes.add(pattern);
      await page.route(pattern, handler);
    }
    const visited = new Set<string>();
    async function openSection(section: string) {
      // The app caches reviews by salon. Start with a fresh document when revisiting a section.
      if (visited.size === 0 || visited.has(section)) {
        await page.goto(app.url);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        visited.clear();
      }
      visited.add(section);
      await openBusinessMenu(page, section);
    }
    test.beforeAll(async ({ browser }) => {
      page = await browser.newPage({
        viewport: { width, height: 844 },
        isMobile: true,
        locale: 'pl-PL',
      });
      await installAuditSession(page, 'owner');
    });
    test.afterEach(async () => {
      if (test.info().status === 'passed')
        await page.getByRole('button', { name: pl.reviews.back, exact: true }).click();
      for (const pattern of routes) await page.unroute(pattern);
      routes.clear();
    });
    test.afterAll(async () => {
      await page?.close();
    });
    for (const unanswered of [false, true]) {
      test(`retries a reply and restores focus (unanswered filter: ${unanswered})`, async () => {
        const r = pl.reviews;
        await mock(base + '/review-settings', (route) =>
          route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
        );
        await mock(base + '/reviews*', (route) =>
          route.fulfill({
            json: { ...emptyReviews, items: [review], count: 1, average: 5, unanswered: 1 },
          }),
        );
        const writes: unknown[] = [];
        await mock(base + '/reviews/one/reply', (route) => {
          writes.push(route.request().postDataJSON());
          return writes.length === 1
            ? route.abort('connectionreset')
            : route.fulfill({
                json: { ...review, repliedAt: '2026-12-03T13:00:00Z', reply: 'Dziękuję!' },
              });
        });
        await openSection(r.open);
        if (unanswered) {
          await page.getByRole('button', { name: r.options }).click();
          const filter = page.getByRole('button', { name: r.unanswered.replace('{n}', '1') });
          await Promise.all([
            page.waitForResponse((response) =>
              new URL(response.url()).searchParams.has('unanswered'),
            ),
            filter.click(),
          ]);
        }
        await page.getByRole('button', { name: r.reply, exact: true }).click();
        const field = page.getByRole('textbox', { name: r.replyLabel });
        const save = page.getByRole('button', { name: r.replySave });
        await expectTarget(save);
        for (const [value, message] of [
          ['  ', r.replyRequired],
          ['x'.repeat(1001), '1001 / 1000'],
        ] as const) {
          await field.fill(value);
          await save.click();
          await expect(field).toHaveAccessibleDescription('! ' + message);
        }
        expect(writes).toEqual([]);
        await field.fill('Dziękuję!');
        await save.click();
        await expect(field.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
          pl.offline.title,
        );
        await expect(field).toHaveValue('Dziękuję!');
        await save.click();
        if (unanswered) {
          await expect(page.getByRole('status')).toHaveText(r.none);
          await expect(
            page.getByRole('heading', {
              name: r.summary.replace('{average}', '5,0').replace('{count}', '1'),
            }),
          ).toBeFocused();
        } else {
          await expect(
            page.getByLabel(r.replyLabel + ': Dziękuję!', { exact: true }),
          ).toBeFocused();
        }
        const expectedWrite = {
          text: 'Dziękuję!',
          expectedUpdatedAt: review.updatedAt,
          expectedRepliedAt: null,
        };
        expect(writes).toEqual([expectedWrite, expectedWrite]);
      });
    }
    test('keeps message edits after a failed save', async () => {
      const m = pl.messages;
      const writes: unknown[] = [];
      await mock(base, (route) => {
        if (route.request().method() === 'GET') return route.fallback();
        const body = route.request().postDataJSON();
        writes.push(body);
        return writes.length === 1
          ? route.abort('connectionreset')
          : route.fulfill({
              json: { ...body, reminderHoursBefore: 24, waitlistHoldMinutes: 0, version: 2 },
            });
      });
      await openSection(m.open);
      await openMessageRow(page, m.rebook);
      await page.getByRole('button', { name: m.other, exact: true }).click();
      const days = page.getByRole('textbox', { name: m.rebookDays });
      const save = page.getByRole('button', { name: m.save, exact: true });
      await days.fill('6');
      await save.click();
      await expect(days).toHaveAccessibleDescription('! ' + m.badDays);
      await days.fill('30');
      await page.getByRole('switch', { name: m.rebookText }).check();
      const text = page.getByRole('textbox', { name: m.rebookText });
      await text.fill('Zapraszamy ponownie');
      await expectTarget(save);
      await save.click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(text).toHaveValue('Zapraszamy ponownie');
      await save.click();
      await expect(page.getByRole('status')).toHaveText(m.saved);
      expect(writes).toEqual(
        Array(2).fill({
          version: 1,
          rebookReminderDays: 30,
          rebookReminderText: 'Zapraszamy ponownie',
        }),
      );
    });

    test('prevents overlapping individual and bulk read receipts', async () => {
      const n = pl.notifications;
      const notice = {
        id: 'one',
        organizationId: 'org',
        appointmentId: null,
        type: 'appointment.cancelled',
        read: false,
        data: {
          locationId: 'loc',
          date: '2026-12-03',
          time: '09:00',
          staffName: 'Jan',
          serviceName: 'Broda',
          customerName: 'Maria',
          by: 'client',
        },
      };
      await mock('**/v1/me/notifications?*', (route) => route.fulfill({ json: [notice] }));
      const writes: unknown[] = [];
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      await mock('**/v1/me/notifications/read', async (route) => {
        writes.push(route.request().postDataJSON());
        await pending;
        await route.fulfill({ json: { updated: 1 } });
      });
      await openSection(n.open);
      const item = page.getByRole('button', { name: /Nowe: .*Maria/ });
      const all = page.getByRole('button', { name: n.readAll });
      await expectTarget(item);
      try {
        await item.dblclick();
        await expect(all).toBeDisabled();
      } finally {
        release();
      }
      await expect(page.getByRole('listitem', { name: /Maria/ })).toBeVisible();
      await expect(all).toHaveCount(0);
      expect(writes).toEqual([{ ids: ['one'] }]);
    });
  });
}

for (const [locale, t] of Object.entries({ pl, en, uk, ru })) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated sections and empty states', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(base + '/reviews', (route) => route.fulfill({ json: emptyReviews }));
      await page.route(base + '/review-settings', (route) =>
        route.fulfill({ json: { enabled: true, version: 1, requestHours: 24 } }),
      );
      await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [] }));
      await page.goto(app.url);
      for (const section of [t.reviews, t.messages, t.notifications]) {
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        if ((await more.getAttribute('aria-selected')) !== 'true') await more.click();
        await page.getByRole('button', { name: section.open, exact: true }).click();
        await expect(page.getByRole('heading', { name: section.title, exact: true })).toBeVisible();
        if (section === t.messages) {
          await expect(page.getByRole('switch', { name: t.messages.rebookOn })).toBeVisible();
          await openMessageRow(page, t.messages.rebook);
          await expect(page.getByRole('group', { name: t.messages.rebookDays })).toBeVisible();
          await page.getByRole('button', { name: t.visit.close, exact: true }).click();
        } else
          await expect(page.getByRole('status')).toHaveText(
            section === t.reviews ? t.reviews.none : t.notifications.empty,
          );
        await page.getByRole('button', { name: section.back, exact: true }).click();
      }
    });
  });
}
