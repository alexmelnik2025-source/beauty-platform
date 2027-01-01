import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.ru;
const n = t.notifications;
const path = '**/v1/me/notifications/open-visits?*';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'ru-RU' });

async function inbox(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-26T22:30:00Z'));
  await installAuditSession(page, 'owner');
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({
      json: [
        {
          id: 'notice',
          organizationId: 'org',
          type: 'shop.low_stock',
          createdAt: '2026-12-14T09:00:00Z',
          appointmentId: null,
          read: true,
          data: { locationId: 'loc', productName: 'Oil', stock: 1, threshold: 3 },
        },
      ],
    }),
  );
  const limits: number[] = [];
  await page.route(path, (route) => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
    limits.push(limit);
    const date = '2026-12-14';
    const visits = Array.from({ length: Math.min(limit, 250) }, (_, i) => ({
      appointmentId: String(i),
      date,
      time: '10:00',
      customerName: i ? 'Klient ' + i : '   ',
      serviceName: 'Strzyżenie krótkie',
      staffName: 'Ilian',
    }));
    return route.fulfill({ json: { total: 250, days: [{ date, count: 250 }], visits } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: n.open, exact: true }).click();
  await expect(page.getByTestId('open-visits')).toBeVisible();
  return limits;
}

test('a failed refresh still has a retry after opening the cached list', async ({ page }) => {
  await inbox(page);
  await page.route('**/v1/health', (r) => r.abort());
  await page.route(path, (r) => r.abort(), { times: 1 });
  await page.getByRole('button', { name: t.day.refresh, exact: true }).click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await page.route(path, (route) => route.fulfill({ json: { total: 0, days: [], visits: [] } }));
  await page.getByRole('button', { name: t.retry + ': ' + n.openVisits.title }).click();
  await expect(page.getByRole('status')).toHaveText(n.openVisits.empty);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the rest of a long list is read once and retried after a failure', async ({ page }) => {
  const limits = await inbox(page);
  await page.route(path, (r) => r.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(n.openVisits.loadError);
  // Meanwhile the day is there with its whole number, without a name that may be wrong.
  const day = page.getByRole('listitem').getByRole('button');
  await expect(day).toHaveAccessibleName('14 декабря, Понедельник, Не закрыто 250 визитов');
  await page
    .getByRole('button', { name: t.retry + ': ' + n.openVisits.title })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(day).toHaveAccessibleName('14 декабря, Понедельник · Ilian, Не закрыто 250 визитов');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(limits).toEqual([100, 1000]);
  await day.click();
  await expect(page.getByRole('listitem')).toHaveCount(250);
});

test('a blank name has a visible and spoken fallback at large text', async ({ page }) => {
  await inbox(page);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  await page.getByRole('listitem').getByRole('button').click();
  await expect(page.getByRole('listitem')).toHaveCount(250);
  const row = page.getByRole('listitem').first().getByRole('button');
  await expect(row).toHaveAccessibleName('10:00, ' + t.day.walkIn + ', Strzyżenie krótkie, Ilian');
  await expect(row).toContainText(t.day.walkIn);
  await expectAuditTextFits(row);
  const box = await row.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
});
