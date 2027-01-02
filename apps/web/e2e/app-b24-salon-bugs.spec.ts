import { expect, test, type Page } from '@playwright/test';
import { en } from '../../mobile-business/src/locales/en';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openWeek } from './calendar-panel';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'en-GB' });
const preview = useAuditPreview();

async function resume(page: Page) {
  await page.evaluate(() => {
    for (const value of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
}

for (const trigger of ['resume', '403', 'expired session']) {
  test('staff access after ' + trigger, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-21T09:00:00Z') });
    await installAuditSession(page, 'staff', { frontDesk: true });
    await page.goto(preview());
    const clients = page.getByRole('tab', { name: en.clients.open, exact: true });
    await expect(clients).toBeVisible();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page.route('**/v1/organizations/org/permissions', (route) =>
      route.fulfill({
        json: { permissions: [], me: { role: 'staff', permissions: { frontDesk: false } } },
      }),
    );
    if (trigger === 'resume') {
      await resume(page);
    } else {
      if (trigger === 'expired session')
        await page.route('**/v1/auth/refresh', (route) => route.fulfill({ status: 401, json: {} }));
      await page.route(
        '**' + auditBase + '/calendar?*',
        (route) => route.fulfill({ status: trigger === '403' ? 403 : 401, json: {} }),
        { times: 1 },
      );
      await openWeek(page);
      await page.getByTestId('day-2026-12-22').click();
    }
    await expect(clients).toHaveCount(0);
    if (trigger === 'expired session')
      await expect(page.getByRole('heading', { name: en.signIn.title })).toBeVisible();
    else
      await expect(
        page.getByRole('tab', { name: en.navigation.calendar, exact: true }),
      ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });
}

test('unchanged access keeps the current tab and a new grant appears on resume', async ({
  page,
}) => {
  await installAuditSession(page, 'staff');
  const path = '**/v1/organizations/org/permissions';
  await Promise.all([page.waitForResponse(path), page.goto(preview())]);
  const more = page.getByRole('tab', { name: en.navigation.more, exact: true });
  await more.click();
  await Promise.all([page.waitForResponse(path), resume(page)]);
  await expect(more).toHaveAttribute('aria-selected', 'true');
  const clients = page.getByRole('tab', { name: en.clients.open, exact: true });
  await expect(clients).toHaveCount(0);
  await page.route(path, (route) =>
    route.fulfill({
      json: { permissions: [], me: { role: 'staff', permissions: { frontDesk: true } } },
    }),
  );
  await resume(page);
  await expect(clients).toBeVisible();
});
