import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
const url = useAuditPreview();

test('read hidden options once on demand and keep the review draft', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const r = pl.reviews;
  const reads = { settings: 0, staff: 0 };
  await page.route('**' + auditBase + '/reviews', (route) =>
    route.fulfill({
      json: {
        items: [],
        count: 0,
        average: null,
        stars: [],
        unanswered: 0,
        staff: [],
        services: [],
        enabled: false,
        nextBefore: null,
      },
    }),
  );
  await page.route('**' + auditBase + '/review-settings', (route) => {
    reads.settings++;
    return route.fulfill({ json: { enabled: false, requestHours: 24, version: 1 } });
  });
  await page.goto(url());
  await openBusinessMenu(page, r.open);
  await expect(page.getByText(r.none, { exact: true })).toBeVisible();
  expect(reads.settings).toBe(0);
  await button(r.options).click();
  await button(r.collect).click();
  await button(r.options).click();
  await button(r.options).click();
  await expect(button(r.collect)).toHaveAttribute('aria-pressed', 'true');
  await button(r.back).click();
  await page.route('**' + auditBase + '/staff', (route) => {
    reads.staff++;
    return route.fulfill({ json: [{ id: 'fh', displayName: 'Anna FH', active: true }] });
  });
  await openBusinessMenu(page, pl.bookingLink.open);
  const more = button(pl.navigation.more);
  await expect(more).toBeVisible();
  expect(reads.staff).toBe(0);
  await more.click();
  await button('Anna FH').click();
  await more.click();
  await more.click();
  await expect(page.getByTestId('staff-qr')).toBeVisible();
  expect(reads).toEqual({ settings: 1, staff: 1 });
});
