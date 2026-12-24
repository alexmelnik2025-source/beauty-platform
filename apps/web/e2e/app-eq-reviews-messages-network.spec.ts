import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openMessageRow } from './message-row';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
const base = '**' + auditBase;
for (const width of [320, 390]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
    });

    test('retries the same reviews page without losing or duplicating rows', async ({ page }) => {
      const first = {
        id: 'a',
        customerName: 'Anna',
        staffName: 'Jan',
        serviceName: 'Broda',
        visitStartAt: '2026-12-03T08:00:00Z',
        rating: 5,
        text: 'Super',
        reply: null,
      };
      const cursors: (string | null)[] = [];
      await page.route(base + '/review-settings', (route) =>
        route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
      );
      await page.route(base + '/reviews*', (route) => {
        const before = new URL(route.request().url()).searchParams.get('before');
        cursors.push(before);
        if (cursors.length === 2) return route.abort();
        return route.fulfill({
          json: {
            enabled: true,
            count: 2,
            average: 5,
            stars: [0, 0, 0, 0, 2],
            staff: [],
            services: [],
            unanswered: 2,
            nextBefore: before ? null : 'a',
            items: before ? [first, { ...first, id: 'b', text: 'Bravo' }] : [first],
          },
        });
      });
      await page.goto(url());
      await openBusinessMenu(page, pl.reviews.open);
      await page.getByRole('button', { name: pl.reviews.more, exact: true }).click();
      await expect(page.getByText('Super', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: pl.day.refresh, exact: true }).click();
      await expect(page.getByText('Bravo', { exact: true })).toBeVisible();
      await expect(page.getByText('Super', { exact: true })).toHaveCount(1);
      expect(cursors).toEqual([null, 'a', 'a']);
    });

    test('keeps unread notifications through failed refresh and mark-all', async ({ page }) => {
      const n = pl.notifications;
      const notice = {
        id: 'a',
        organizationId: 'org',
        type: 'appointment.cancelled',
        read: false,
        createdAt: '2026-03-28T14:00:00Z',
        data: {
          locationId: 'loc',
          customerName: 'Alicja',
          serviceName: 'Broda',
          staffName: 'Jan',
          start: '2026-03-28T23:15:00Z',
        },
      };
      let reads = 0;
      await page.route('**/v1/me/notifications?limit=100', (route) =>
        ++reads === 2 ? route.abort() : route.fulfill({ json: [notice] }),
      );
      const writes: unknown[] = [];
      await page.route('**/v1/me/notifications/read', (route) => {
        writes.push(route.request().postDataJSON());
        return writes.length === 1 ? route.abort() : route.fulfill({ json: { updated: 1 } });
      });
      await page.goto(url());
      await openBusinessMenu(page, n.open);
      const list = page.getByRole('list', { name: n.title });
      const unread = list.getByRole('button', { name: /Nowe: .*Alicja/ });
      await expect(unread).toBeVisible();
      await list.getByRole('button', { name: pl.day.refresh, exact: true }).click();
      const retry = page
        .getByTestId('offline-banner')
        .getByRole('button', { name: pl.offline.retry });
      await expect(retry).toBeVisible();
      await expect(unread).toBeVisible();
      await retry.click();
      await list.getByRole('button', { name: n.readAll }).click();
      await expect(list.getByRole('alert')).toHaveText(pl.error.network);
      await expect(unread).toBeVisible();
      await list.getByRole('button', { name: pl.retry, exact: true }).click();
      await expect(list.getByRole('listitem', { name: /Alicja/ })).toBeVisible();
      expect(reads).toBe(3);
      expect(writes).toEqual([{ all: true }, { all: true }]);
    });

    test('previews the edited draft before the old response arrives and keeps it on save failure', async ({
      page,
    }) => {
      const m = pl.messages;
      await page.route(base, (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              json: {
                version: 1,
                reminderHoursBefore: 24,
                waitlistHoldMinutes: 0,
                rebookReminderDays: 30,
                rebookReminderText: 'Pierwszy tekst',
              },
            })
          : route.abort(),
      );
      let release!: () => void;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(base + '/notification-preview', async (route) => {
        const { salonText } = route.request().postDataJSON();
        if (salonText === 'Pierwszy tekst') await wait;
        await route.fulfill({ json: { subject: 'Email', text: salonText } });
      });
      await page.goto(url());
      await openBusinessMenu(page, m.open);
      await openMessageRow(page, m.rebook);
      const preview = page.getByRole('button', { name: m.preview + ' — ' + m.rebook });
      const field = page.getByRole('textbox', { name: m.rebookText });
      await Promise.all([page.waitForRequest(base + '/notification-preview'), preview.click()]);
      await field.fill('Nowy tekst');
      await preview.click();
      const latest = page.getByRole('dialog').getByText('Nowy tekst', { exact: true });
      await expect(latest).toBeVisible();
      const old = page.waitForResponse(base + '/notification-preview');
      release();
      await (await old).finished();
      await expect(latest).toBeVisible();
      await page.getByRole('button', { name: pl.visit.close, exact: true }).click();
      await page.getByRole('button', { name: m.save, exact: true }).click();
      await expect(page.getByText(pl.error.network)).toBeVisible();
      await expect(field).toHaveValue('Nowy tekst');
      await expect(page.getByText(m.saved, { exact: true })).toHaveCount(0);
    });
  });
}
