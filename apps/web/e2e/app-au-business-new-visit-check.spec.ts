import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chosenTime, openDetails, openOtherTime } from './new-visit';

const url = useAuditPreview();
const base = '**' + auditBase;
const date = '2027-01-15';
const staff = { id: 'staff', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie i modelowanie długich włosów',
  active: true,
  durationMinutes: 30,
  priceGrosze: 9000,
  staffIds: ['staff'],
  sortOrder: 0,
};

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ viewport: { width, height: 800 }, isMobile: true, locale });
      const ownerWidth = locale === 'pl' || locale === 'uk' ? 320 : 390;
      const role = width === ownerWidth ? 'owner' : 'staff';
      test(role + ' retries availability and corrects errors in place', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const n = t.newVisit;
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByRole('textbox', { name, exact: true });
        await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
        await installAuditSession(page, role);
        await page.route(base + '/staff', (r) =>
          r.fulfill({ json: [{ ...staff, userId: role === 'staff' ? 'user' : null }] }),
        );
        await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
        let failed = false;
        await page.route(base + '/availability?*', (r) => {
          if (!failed) {
            failed = true;
            return r.abort('connectionreset');
          }
          const day = new URL(r.request().url()).searchParams.get('from');
          return r.fulfill({
            json: {
              timezone: 'Europe/Warsaw',
              durationMinutes: 30,
              slots:
                day === date
                  ? []
                  : [{ date: day, time: '11:00', start: day + 'T10:00:00Z', staffIds: ['staff'] }],
            },
          });
        });
        const writes: unknown[] = [];
        await page.route(base + '/appointments', (r) => {
          writes.push(r.request().postDataJSON());
          return r.fulfill({
            status: 409,
            json: {
              error: {
                code: role === 'staff' ? 'CUSTOMER_EMAIL_EXISTS' : 'SLOT_TAKEN',
                message: 'Conflict',
              },
            },
          });
        });
        await page.route('**/v1/organizations/org/customers?*', (r) =>
          r.fulfill({ json: [{ id: 'ewa', name: 'Ewa Kowalska', phone: null, email: null }] }),
        );
        await page.goto(url());
        await button(t.day.actions).click();
        await button(n.title).click();
        await enlargeText(page.getByRole('heading', { name: n.title }), width);
        if (role === 'owner') {
          await page.route(base + '/calendar?*', (r) =>
            r.fulfill({
              json: {
                staff: [
                  {
                    ...staff,
                    days: [{ date: '2027-01-16', intervals: [{ start: '09:00', end: '18:00' }] }],
                  },
                ],
                appointments: [],
                timeOff: [],
              },
            }),
          );
        }
        await button(/^Strzyżenie/).click();
        const time = page.getByRole('group', { name: n.time, exact: true });
        const save = button(new RegExp('^' + n.save));
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(save).toBeDisabled();
        await openDetails(page, n);
        await field(n.note).fill('AU');
        await page.setViewportSize({ width, height: 410 });
        await expect(field(n.note)).toBeInViewport({ ratio: 1 });
        await expect
          .poll(async () => {
            const box = (await field(n.note).boundingBox())!;
            return box.y + box.height;
          })
          .toBeLessThanOrEqual((await save.boundingBox())!.y);
        await page.setViewportSize({ width, height: 800 });
        await button(t.offline.retry).click();
        await expect(time).toContainText(n.noTimes);
        await button(n.nextDay).click();
        await expect(button('11:00')).toBeVisible();
        const walkIn = page.getByRole('checkbox', { name: n.walkIn });
        await save.click();
        await expect(time).toHaveAccessibleDescription('! ' + n.pickTime);
        await expect(walkIn).toHaveCount(0);
        await openOtherTime(page, n);
        await walkIn.click();
        await expect(field(n.startTime)).toHaveAttribute('aria-invalid', 'false');
        await expect(button(n.today)).toHaveAttribute('aria-pressed', 'true');
        await walkIn.click();
        if (role === 'owner') {
          const outside = field(n.outsideWork);
          await outside.fill('25:00');
          await save.click();
          await expect(outside).toHaveAccessibleDescription('! ' + n.badTime);
          await expect(outside).toBeFocused();
          await outside.fill('12:00');
          await save.click();
          await expect(outside).toHaveAccessibleDescription('! ' + n.chooseOutside);
        }
        await button('11:00').click();
        await expect(chosenTime(page, n, '11:00')).toBeVisible();
        await expect(field(n.note)).toHaveValue('AU');
        await expectAuditTextFits(page.locator('#root'));
        await expect(page.locator('#root')).not.toContainText(/newVisit\.|undefined|\bNaN\b/);
        for (const control of await page
          .locator('[role=button],[role=checkbox],input,textarea')
          .all()) {
          await expect(control).toHaveAccessibleName(/\S/);
          const box = (await control.boundingBox())!;
          expect(
            Math.min(box.width, box.height),
            (await control.getAttribute('aria-label')) ?? '',
          ).toBeGreaterThanOrEqual(44);
        }
        if (role === 'owner') {
          await field(n.search).fill('Ewa');
          await button('Ewa Kowalska').click();
          await save.click();
          await expect(time).toHaveAccessibleDescription('! ' + n.problem.taken);
          await expect(time.getByRole('alert')).toBeInViewport({ ratio: 1 });
          await expect(button(n.changeClient)).toBeVisible();
          expect(writes).toEqual([expect.objectContaining({ customerId: 'ewa', note: 'AU' })]);
        } else {
          await expect(field(n.search)).toHaveCount(0);
          await field(n.name).fill('Ewa');
          await field(n.phone).fill('600100200');
          await field(n.email).fill('ewa@example.com');
          await save.click();
          const email = field(n.email);
          await expect(email).toHaveAccessibleDescription('! ' + t.clientCard.emailExists);
          await expect(email).toBeFocused();
          await page.setViewportSize({ width, height: 410 });
          await expect(email).toBeInViewport({ ratio: 1 });
          await expect(
            page.getByRole('alert').filter({ hasText: t.clientCard.emailExists }),
          ).toBeInViewport({ ratio: 1 });
          await email.fill('ewa2@example.com');
          await expect(email).toHaveAttribute('aria-invalid', 'false');
          expect(writes).toEqual([
            expect.objectContaining({
              customer: { name: 'Ewa', phone: '+48600100200', email: 'ewa@example.com', locale },
              note: 'AU',
            }),
          ]);
        }
      });
    });
  }
}
