import { openImport } from './product-import';
import { expect, test } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

const n = pl.notifications;
function notice(id: string, customerName: string, locationId = 'loc') {
  return {
    id,
    organizationId: 'org',
    type: 'appointment.cancelled',
    appointmentId: null,
    read: false,
    createdAt: '2026-12-03T08:00:00Z',
    data: {
      locationId,
      start: '2026-12-03T08:00:00Z',
      date: '2026-12-03',
      time: '09:00',
      serviceName: 'Strzyżenie z konsultacją i modelowaniem',
      staffName: 'Maria',
      customerName,
      by: 'client',
    },
  };
}

test('the empty salon inbox is announced after loading', async ({ page }) => {
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({ json: [notice('other', 'Inny salon', 'elsewhere')] }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, n.open);
  await scaleAuditText(page, page.getByRole('heading', { name: n.title }));
  const inbox = page.getByRole('list', { name: n.title });
  await expect(inbox.getByRole('status')).toHaveText(n.empty);
  await expectAuditTextFits(inbox.getByRole('status'));
  await expect(inbox.getByRole('button', { name: n.readAll })).toHaveCount(0);
  await expect(inbox.getByRole('button', { name: pl.history.more })).toHaveCount(0);
});

test('older notices retry at the same cursor and read receipts require confirmation', async ({
  page,
}) => {
  const pageOne = Array.from({ length: 99 }, (_, i) => notice(String(i), `Klient ${i}`));
  pageOne.push(notice('boundary', 'Inny salon', 'elsewhere'));
  const oldest = notice('oldest', 'Aleksandra Kowalska');
  const pages: (string | null)[] = [];
  await page.route('**/v1/me/notifications?*', (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    pages.push(before);
    if (before && pages.length === 2) return route.abort('internetdisconnected');
    return route.fulfill({ json: before ? [oldest] : pageOne });
  });
  const receipts: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (route) => {
    receipts.push(route.request().postDataJSON());
    if (receipts.length === 1) return route.abort('internetdisconnected');
    return route.fulfill({ json: { updated: 1 } });
  });

  await page.goto(app.url);
  await openBusinessMenu(page, n.open);
  await scaleAuditText(page, page.getByRole('heading', { name: n.title }));
  const list = page.getByRole('list', { name: n.title });
  // FlatList measures rows as they enter its render window. Reach the real page
  // boundary before pressing the footer, which moves while rows are measured.
  const lastOnPage = list.getByRole('button', { name: /Klient 98 ·/ });
  const more = list.getByRole('button', { name: pl.history.more, exact: true });
  await expect(async () => {
    await list.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(lastOnPage).toBeInViewport({ ratio: 1, timeout: 500 });
    await expect(more).toBeInViewport({ ratio: 1, timeout: 500 });
  }).toPass({ timeout: 15000 });
  await more.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  const retry = page.getByTestId('offline-banner').getByRole('button', { name: pl.offline.retry });
  await expectAuditTextFits(retry);
  await retry.click();
  await expect(more).toHaveCount(0);
  const unread = list.getByRole('button', {
    name: /^Nowe: Wizyta odwołana, .*Aleksandra Kowalska/,
  });
  await expect(unread).toHaveAccessibleName(
    /09:00, .*Strzyżenie z konsultacją i modelowaniem · Maria.*przez klienta/,
  );
  await expectAuditTextFits(unread);
  await unread.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(unread).toBeVisible();
  await list.getByRole('button', { name: /Spróbuj ponownie: .*Aleksandra Kowalska/ }).click();
  await expect(list.getByRole('listitem', { name: /Aleksandra Kowalska/ })).toBeVisible();
  await expect(unread).toHaveCount(0);
  await expect(list.getByRole('alert')).toHaveCount(0);
  expect(pages).toEqual([null, 'boundary', 'boundary']);
  expect(receipts).toEqual([{ ids: ['oldest'] }, { ids: ['oldest'] }]);
});

test('Base reports an unavailable service and an overdue update, then recovers after retry', async ({
  page,
}) => {
  const s = pl.shop.base;
  const path = '**' + auditBase + '/shop/integrations/base';
  let reads = 0;
  let syncs = 0;
  await page.route(path, (route) => {
    reads++;
    if (reads === 1)
      return route.fulfill({ status: 503, json: { error: { code: 'BASE_UNREACHABLE' } } });
    return route.fulfill({
      json: {
        connected: true,
        tokenReadable: true,
        inventoryId: '1',
        tokenHint: '1234',
        importedProducts: 32,
        syncEveryMinutes: 60,
        lastImportAt: null,
        lastErrorCode: syncs === 2 ? 'BASE_UNREACHABLE' : null,
        lastSyncAt: new Date(Date.now() - (syncs >= 2 ? 0 : 3 * 86400000)).toISOString(),
      },
    });
  });
  await page.route(path + '/sync', (route) => {
    syncs++;
    if (syncs === 1)
      return route.fulfill({ status: 503, json: { error: { code: 'BASE_UNREACHABLE' } } });
    if (syncs === 2)
      return route.fulfill({
        json: { checked: 0, changed: 0, missing: 0, errorCode: 'BASE_UNREACHABLE' },
      });
    return route.fulfill({ json: { checked: 32, changed: 2, missing: 0, errorCode: null } });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await page.getByRole('tab', { name: pl.navigation.shopSettingsTab, exact: true }).click();
  await openImport(page, 'pl');
  const title = page.getByRole('heading', { name: s.title, exact: true });
  await scaleAuditText(page, title);
  const retry = page.getByRole('button', { name: `${pl.day.refresh}: ${s.title}`, exact: true });
  await expect(page.getByRole('alert').filter({ hasText: s.errors.unreachable })).toBeVisible();
  await expectAuditTextFits(retry);
  await retry.click();
  const card = page.getByRole('group', { name: s.title });
  const stale = fill(s.syncedAt, { when: fill(s.daysAgo, { n: '3' }) });
  await expect(title).toHaveAccessibleDescription(stale);
  await expectAuditTextFits(card.getByRole('alert'));
  const more = card.getByRole('button', { name: `${pl.navigation.more}: ${s.title}` });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const sync = card.getByRole('button', { name: s.syncNow, exact: true });
  await sync.click();
  await expectAuditTextFits(card.getByRole('alert').filter({ hasText: s.errors.unreachable }));
  await sync.click();
  await expect(title).toHaveAccessibleDescription(
    fill(s.failedAt, { when: s.justNow, why: s.errors.unreachable }),
  );
  await expect(card.getByRole('alert')).toHaveCount(1);
  await expect(card.getByRole('status')).toHaveCount(0);
  await sync.click();
  await expect(card.getByRole('status')).toHaveText('Sprawdzono: 32 · zmieniono: 2');
  await expect(title).toHaveAccessibleDescription(fill(s.connected, { hint: '1234', n: '32' }));
  await expect(card.getByRole('alert')).toHaveCount(0);
  expect(syncs).toBe(3);
});

test('read all keeps other salons unread and includes older pages of this salon', async ({
  page,
}) => {
  const first = Array.from({ length: 100 }, (_, i) => notice(String(i), 'Anna'));
  const otherOrg = { ...notice('foreign', 'Ewa'), organizationId: 'other' };
  const older = [notice('other', 'Maria', 'elsewhere'), otherOrg, notice('old', 'Jan')];
  await page.route('**/v1/me/notifications?*', (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    return route.fulfill({ json: before === '99' ? older : first });
  });
  const writes: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { updated: 1 } });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, n.open);
  const all = page.getByRole('button', { name: n.readAll });
  await expect(all).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(all);
  await all.click();
  await expect(all).toHaveCount(0);
  expect(writes).toEqual([{ ids: ['old'] }, { ids: first.map((item) => item.id) }]);
});
