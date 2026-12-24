import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 390, height: 760 }, isMobile: true, locale: 'pl-PL' });

test('retry an interrupted search once and reuse the result until the filter changes', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const terms: string[] = [];
  const c = pl.clients;
  await page.route('**/v1/organizations/org/customers?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const term = params.get('search') ?? '';
    terms.push(params.has('newDays') ? term + ':' + params.get('newDays') : term);
    if (terms.length === 3) return route.abort('connectionreset');
    return route.fulfill({ json: [] });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  await expect(page.getByText(c.emptyHint)).toBeVisible();
  const search = page.getByRole('textbox', { name: c.search });
  await search.press('Enter');
  await expect.poll(() => terms.length).toBe(2);
  await expect(page.getByText(c.emptyHint)).toBeVisible();
  await search.fill('Ewa');
  const banner = page.getByTestId('offline-banner');
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  await expect(page.getByText(c.searchHint)).toBeVisible();
  await expect(banner).toHaveCount(0);
  expect(terms).toEqual(['', '', 'Ewa', 'Ewa']);
  await search.fill(' Ewa ');
  await search.press('Enter');
  await page.getByRole('switch', { name: c.newcomers }).click();
  await expect.poll(() => terms.length).toBe(5);
  await expect(page.getByText(c.searchHint)).toBeVisible();
  expect(terms).toEqual(['', '', 'Ewa', 'Ewa', 'Ewa:30']);
});
