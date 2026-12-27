import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { openMessageRow } from './message-row';

const url = useAuditPreview();
const m = pl.messages;
const n = pl.notifications;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

for (const choice of ['14', m.birthdaySendOnDay]) {
  test('birthday discount error survives choosing ' + choice, async ({ page }) => {
    await page.goto(url());
    await openBusinessMenu(page, m.open);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openMessageRow(page, m.birthday);
    const discount = page.getByRole('group', { name: m.birthdayDiscountPercent, exact: true });
    await discount.getByRole('button', { name: m.other }).click();
    const field = page.getByRole('textbox', { name: m.birthdayDiscountPercent });
    await field.fill('101');
    await page.getByRole('button', { name: m.save, exact: true }).click();
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(/100/);
    await page.getByRole('button', { name: choice, exact: true }).click();
    await expect(field).toHaveAccessibleDescription(/100/);
    await field.fill('10');
    await expect(field).toHaveAccessibleDescription('');
  });
}

test('an empty refresh drops the read-all action for older news', async ({ page }) => {
  const notices = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    organizationId: 'org',
    type: 'appointment.cancelled',
    read: true,
    createdAt: '2026-12-03T08:00:00Z',
    data: { locationId: 'loc', date: '2026-12-03', time: '09:00', serviceName: 'Broda' },
  }));
  let refreshed = false;
  let opened = false;
  await page.route('**/v1/me/notifications?*', (route) => {
    opened = true;
    return route.fulfill({ json: refreshed ? [] : notices });
  });
  await page.route('**/v1/me/notifications/unread-count*', (route) =>
    route.fulfill({ json: { unread: opened && !refreshed ? 1 : 0 } }),
  );
  await page.goto(url());
  await openBusinessMenu(page, n.open);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const inbox = page.getByRole('list', { name: n.title });
  const all = inbox.getByRole('button', { name: n.readAll });
  await expect(all).toBeVisible();
  refreshed = true;
  await inbox.getByRole('button', { name: pl.day.refresh, exact: true }).click();
  await expect(inbox.getByRole('status')).toHaveText(n.empty);
  await expectAuditTextFits(inbox.getByRole('status'));
  await expect(all).toHaveCount(0);
});

test('message summary buttons have a 44 px touch target at default text size', async ({ page }) => {
  await page.goto(url());
  await openBusinessMenu(page, m.open);
  const row = page.getByRole('button', { name: m.daysReminder + ' — ' });
  await expect(row).toBeVisible();
  expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});
