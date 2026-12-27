import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { pickLastDay, saveDates, setHours } from './schedule-form';

const url = useAuditPreview();
const org = '**/v1/organizations/org';
const staff = '**' + auditBase + '/staff/staff';
const s = pl.schedule;
const z = pl.team;

for (const width of [320, 390]) {
  test.describe(`team at ${width}px`, () => {
    test.use({ locale: 'pl-PL', viewport: { width, height: 760 }, isMobile: true });
    test('checks the invitation role and saved week, then identifies a rejected note', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const email = 'em@example.test';
      let invites = 0,
        puts = 0;
      let weekly: unknown[] = [];
      await page.route(org + '/members', (r) => r.fulfill({ json: [] }));
      await page.route(org + '/invitations', (r) => {
        if (r.request().method() === 'POST') {
          invites++;
          return r.fulfill({ status: 201, body: '{' });
        }
        return r.fulfill({
          json: invites
            ? [{ id: 'i', email, role: 'staff', locationIds: ['loc'], status: 'pending' }]
            : [],
        });
      });
      await page.route(staff + '/working-hours', (r) => {
        if (r.request().method() === 'PUT') {
          puts++;
          weekly = r.request().postDataJSON().days;
          return r.abort('connectionreset');
        }
        return r.fulfill({ json: { timezone: 'Europe/Warsaw', weekly, overrides: [] } });
      });
      await page.route(staff + '/time-off', (r) =>
        r.request().method() === 'GET'
          ? r.fulfill({ json: [] })
          : r.fulfill({
              status: 400,
              json: {
                error: {
                  code: 'VALIDATION_ERROR',
                  details: [{ path: 'note', message: 'invalid' }],
                },
              },
            }),
      );
      await page.goto(url());
      await openBusinessMenu(page, pl.businessMenu.teamAndHours);
      await button(z.newPerson).click();
      await field(z.email).fill(email);
      await button(z.send).click();
      await expect(page.getByText(pl.error.network, { exact: true })).toBeVisible();
      await button(z.roles.manager).click();
      await button(z.send).click();
      await expect(page.getByText(pl.rights.changedMeanwhile, { exact: true })).toBeVisible();
      expect(invites).toBe(1);
      await button(z.cancel).click();
      await button(s.teamOpen).click();
      await button('Anna').click();
      await setHours(page, 'wtorek', '09:00', '17:00');
      await button(s.saveWeek).click();
      await expect(page.getByText(pl.error.network, { exact: true })).toBeVisible();
      await button(s.saveWeek).click();
      await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
      expect(puts).toBe(1);
      await button(s.absence).click();
      await pickLastDay(page);
      await field(s.note).fill('Urlop');
      await saveDates(page).click();
      await expect(field(s.note)).toHaveAttribute('aria-invalid', 'true');
      await expect(saveDates(page)).toBeEnabled();
    });
  });
}
