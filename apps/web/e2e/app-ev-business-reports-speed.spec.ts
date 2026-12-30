import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
test.use({ locale: 'pl', viewport: { width: 390, height: 800 }, isMobile: true });

test('loads the till alongside the shift and switches staff without rereading the day', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const date = '2026-12-22';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  let shifts = 0,
    tills = 0;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**' + auditBase + '/reports/settlement?*', async (route) => {
    // The calendar reads the mode first. Hold the full screen read until the till starts.
    if (++shifts === 2) await delayed;
    await route.fulfill({
      json: {
        date,
        controlled: true,
        scope: 'location',
        servicesGrosze: 0,
        productsGrosze: 0,
        staff: ['Anna', 'Maria'].map((name) => ({
          id: name,
          name,
          settled: false,
          missing: 0,
          snapshot: 'open',
          clients: 0,
          totalGrosze: 0,
          cashGrosze: 0,
          cardGrosze: 0,
          tipsOutGrosze: 0,
          visits: [],
        })),
      },
    });
  });
  await page.route('**' + auditBase + '/reports/till-close?*', (route) => {
    tills++;
    return route.fulfill({ json: { date, controlled: true, expectedCashGrosze: 0, close: null } });
  });
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  const open = button(t.day.tillClose);
  await expect(open).toBeVisible();
  tills = 0;
  await open.click();
  try {
    await expect.poll(() => tills).toBe(1);
  } finally {
    release();
  }
  for (const name of ['Anna', 'Maria']) {
    await button(fill(t.accounting.cover, { name })).click();
    await expect(page.getByRole('heading', { name: name + ' · 22.12' })).toBeVisible();
    await button(t.visit.back).click();
  }
  await expect(page.getByLabel(t.accounting.counted, { exact: true })).toBeVisible();
  expect({ shifts, tills }).toEqual({ shifts: 2, tills: 1 });
});
