import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

test('retry a stalled list, replace a pending search and open the current client', async ({
  page,
}) => {
  await page.clock.install();
  await installAuditSession(page, 'owner');
  const path = '**/v1/organizations/org/customers';
  const client = { id: 'ewa', name: 'Ewa Nowak', phone: null, tags: [], note: null };
  const terms: string[] = [];
  await page.route(path + '?*', (route) => {
    const term = new URL(route.request().url()).searchParams.get('search') ?? '';
    terms.push(term);
    if (terms.length === 1 || term === 'Adam') return;
    return route.fulfill({ json: term ? [client] : [{ id: 'ola', name: 'Ola Kot' }] });
  });
  await page.route(path + '/ewa', (route) =>
    route.fulfill({
      json: {
        ...client,
        summary: {},
        visits: [],
        products: { purchases: [], totals: [] },
      },
    }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: 'Klienci', exact: true }).click();
  await expect.poll(() => terms.length).toBe(1);
  await page.clock.fastForward(16000);
  const banner = page.getByTestId('offline-banner');
  await expect(banner).toContainText(pl.offline.title);
  await banner.getByRole('button', { name: pl.offline.retry }).click();
  await expect(page.getByText('Ola Kot')).toBeVisible();
  await expect(banner).toHaveCount(0);
  const search = page.getByRole('textbox', { name: pl.clients.search });
  await search.fill('Adam');
  await expect.poll(() => terms.at(-1)).toBe('Adam');
  await search.fill('Ewa');
  await page.getByText(client.name, { exact: true }).click();
  await expect(page.getByRole('heading', { name: client.name })).toBeVisible();
  expect(terms).toEqual(['', '', 'Adam', 'Ewa']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
