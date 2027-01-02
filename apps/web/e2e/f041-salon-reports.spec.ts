import { expect, test } from '@playwright/test';
import { teamReport } from './my-analysis-fixture';

test.use({ viewport: { width: 320, height: 780 } });

for (const role of ['owner', 'manager', 'staff'] as const) {
  test(role + ' sees no stale totals when restoring a date fails', async ({ page }) => {
    const own = role === 'staff';
    const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
    let failed = false;
    await page.route('**/v1/**', (route) => {
      const url = new URL(route.request().url());
      const key = url.pathname.split('/').pop()!;
      if (key === 'reports') {
        if (failed) return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL' } } });
        const report = teamReport(url);
        return route.fulfill({
          json: {
            ...report,
            location,
            series: [],
            scope: own ? 'own' : 'location',
            amounts: {
              turnoverGrosze: 90000,
              commissionsGrosze: own ? 0 : 36000,
              tipsDueGrosze: 0,
              payoutGrosze: own ? 0 : 36000,
            },
            ownerEarningsGrosze: own ? null : 54000,
            payouts: own ? [] : report.payouts,
          },
        });
      }
      const responses: Record<string, unknown> = {
        refresh: { accessToken: 'test' },
        me: { user: { id: 'me', name: 'Test' }, organizations: [{ id: 'org', name: 'Salon' }] },
        locations: [location],
        permissions: {
          me: { role, access: own ? 'specialist' : role, permissions: { viewOwnEarnings: own } },
        },
        commissions: { staff: [] },
      };
      return route.fulfill({ json: responses[key] ?? [] });
    });

    await page.goto('/pl/app/reports');
    await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
    const print = page.getByRole('button', { name: 'Drukuj', exact: true });
    const totals = page.getByTestId('report-totals');
    await expect(totals).toContainText(/900,00\s*zł/);
    await expect(page.getByTestId('report-earnings')).toHaveCount(own ? 0 : 1);
    if (own) await expect(page.getByText('Widzisz tylko swoje wizyty.')).toBeVisible();
    else await expect(page.getByTestId('report-team-payouts')).toHaveText(/360,00\s*zł/);

    await page.getByRole('button', { name: 'Własny okres' }).click();
    const end = page.locator('input[type=date]').last();
    const date = await end.inputValue();
    await end.fill('');
    await expect(totals).toHaveCount(0);
    failed = true;
    await end.fill(date);
    await expect(page.locator('.alert[role=alert]')).toBeVisible();
    await expect(totals).toHaveCount(0);
    await expect(print).toBeDisabled();
    await expect(page.getByTestId('report-payouts')).toHaveCount(0);

    failed = false;
    await end.fill('');
    await end.fill(date);
    await expect(totals).toContainText(/900,00\s*zł/);
    await expect(print).toBeEnabled();
    await expect(page.locator('.alert[role=alert]')).toHaveCount(0);
  });
}
