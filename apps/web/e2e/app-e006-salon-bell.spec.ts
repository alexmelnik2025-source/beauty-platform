import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
const n = pl.notifications;

function notice(locationId: string, customerName: string) {
  return {
    id: customerName,
    organizationId: 'org',
    type: 'appointment.cancelled',
    appointmentId: null,
    read: false,
    createdAt: '2026-12-03T08:00:00Z',
    data: {
      locationId,
      customerName,
      start: '2026-12-03T08:00:00Z',
      date: '2026-12-03',
      time: '09:00',
      serviceName: 'Broda',
      staffName: 'Jan',
      by: 'client',
    },
  };
}

test('the selected salon gets its own first page and receipts even after 100 newer notices elsewhere', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.route('**/v1/organizations/org/locations', (r) =>
    r.fulfill({
      json: ['loc', 'second'].map((id) => ({ id, name: id, city: 'Warszawa', currency: 'PLN' })),
    }),
  );
  const others = Array.from({ length: 100 }, (_, i) => notice('second', 'Other' + i));
  await page.route('**/v1/me/notifications/unread-count?*', (r) =>
    r.fulfill({
      json: {
        unread: new URL(r.request().url()).searchParams.get('locationId') === 'loc' ? 1 : 100,
      },
    }),
  );
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/me/notifications?*', async (r) => {
    const params = new URL(r.request().url()).searchParams;
    if (params.get('locationId') === 'second') await delayed;
    return r.fulfill({
      json: params.get('locationId') === 'loc' ? [notice('loc', 'Anna Nowak')] : others,
    });
  });
  const receipts: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (r) => {
    receipts.push(r.request().postDataJSON());
    return r.fulfill({ json: { updated: 1 } });
  });
  await page.goto(preview());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('second').click();
  await Promise.all([
    page.waitForRequest('**/v1/me/notifications?*'),
    button(n.open + ' (99+)').click(),
  ]);
  await button(n.back).click();
  await openBusinessMenu(page, pl.changeSalon);
  await button('loc').click();
  await button(n.open + ' (1)').click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(page.getByText(/Anna Nowak/).first()).toBeVisible();
  release();
  await expect(page.getByText(/Other0/)).toHaveCount(0);
  await button(n.readAll).click();
  await expect(button(n.readAll)).toHaveCount(0);
  expect(receipts).toEqual([{ ids: ['Anna Nowak'] }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('returning to an open inbox refreshes notices after an hour in the background', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  let customer = 'Old name';
  await page.route('**/v1/me/notifications?*', (r) =>
    r.fulfill({ json: [notice('loc', customer)] }),
  );
  await page.goto(preview());
  await openBusinessMenu(page, n.open);
  await expect(page.getByText(/Old name/).first()).toBeVisible();
  customer = 'New name';
  await resume(page);
  await expect(page.getByText(/New name/).first()).toBeVisible();
  await expect(page.getByText(/Old name/)).toHaveCount(0);
});

async function resume(page: Page) {
  await page.clock.setFixedTime(new Date(Date.now() + 3600000));
  await page.evaluate(() => {
    for (const value of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
}

test('the offline bell offers retry on resume and a missing visit has a way back', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  let unread = 2;
  await page.route('**/v1/me/notifications/unread-count?*', (r) =>
    unread === -1 ? r.abort('internetdisconnected') : r.fulfill({ json: { unread } }),
  );
  await page.route('**/v1/me/notifications?*', (r) =>
    r.fulfill({
      json: [{ ...notice('loc', 'Anna Nowak'), type: 'appointment.booked', appointmentId: 'gone' }],
    }),
  );
  await page.route('**/v1/me/notifications/read', (r) => r.fulfill({ json: { updated: 1 } }));
  await page.route('**/locations/loc/appointments/gone', (r) =>
    r.fulfill({ status: 404, json: { code: 'NOT_FOUND' } }),
  );
  await page.goto(preview());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button(n.open + ' (2)')).toBeVisible();
  unread = -1;
  await resume(page);
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
  unread = 1;
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  await button(n.open + ' (1)').click();
  await page.getByRole('button', { name: /Anna Nowak/ }).click();
  await expect(page.getByText(pl.error.generic, { exact: true })).toBeVisible();
  await button(pl.visit.back).click();
  await expect(page.getByText(/Anna Nowak/).first()).toBeVisible();
});
