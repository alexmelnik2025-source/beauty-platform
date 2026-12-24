import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 760 }, isMobile: true, locale: 'pl-PL' });
test('reuses the schedule on return and reloads only the saved week', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const s = pl.schedule;
  const path = '**' + auditBase + '/staff/staff/';
  let hours = 0,
    offs = 0,
    roster = 0;
  let weekly: unknown[] = [];
  await page.route(path + 'working-hours', (route) => {
    if (route.request().method() === 'PUT') weekly = route.request().postDataJSON().days;
    else hours++;
    return route.fulfill({ json: { timezone: 'Europe/Warsaw', weekly, overrides: [] } });
  });
  await page.route(path + 'time-off', (route) => {
    offs++;
    return route.fulfill({ json: [] });
  });
  await page.goto(url());
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(s.teamOpen).click();
  await expect(button('Anna')).toBeVisible();
  await page.route('**' + auditBase + '/staff', (route) => {
    roster++;
    return route.fallback();
  });
  for (let i = 0; i < 3; i++) {
    await button('Anna').click();
    await expect(button(pl.staffProfile.edit)).toBeVisible();
    await expect(page.getByText(s.noTimeOff, { exact: true })).toBeVisible();
    await expect(button(s.editWeek)).toBeVisible();
    if (i === 1) {
      await button(s.editWeek).click();
      await page.getByRole('textbox', { name: 'wtorek' }).pressSequentially('9-17');
      await button(s.saveWeek).click();
      await expect(page.getByText(s.weekSaved)).toBeVisible();
    }
    if (i === 2) await expect(page.getByText('09:00–17:00')).toBeVisible();
    await button(s.back).click();
  }
  await expect(button('Anna')).toBeVisible();
  // One editable profile per visit, no additional roster read on Back.
  expect({ roster, hours, offs }).toEqual({ roster: 3, hours: 2, offs: 1 });
});
