import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 568 }, locale: 'pl-PL' });

test('dismissing a returning reminder restores keyboard focus to the strip', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-17T18:30:00Z') });
  await installAuditSession(page, 'staff');
  await page.route('**' + auditBase + '/calendar?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        from: params.get('from'),
        to: params.get('to'),
        location: {
          id: 'loc',
          name: 'Studio DR',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: 15,
        },
        staff: [],
        appointments: [],
        timeOff: [],
        blocks: [],
        settle: {
          date: '2026-12-17',
          staffId: 'staff',
          required: false,
          missing: 1,
          missingGrosze: 8000,
        },
      },
    });
  });
  await page.goto(preview());
  const dialog = page.getByTestId('settle-window');
  await dialog.getByRole('button', { name: 'Zamknij', exact: true }).click();
  const action = page.getByTestId('settle-strip').getByRole('button');
  await action.focus();
  await expect(action).toBeFocused();
  await page.clock.fastForward('10:05');
  await expect(dialog.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(action).toBeFocused();
});
