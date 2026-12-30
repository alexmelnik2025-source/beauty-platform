import { openBusinessMenu } from './mobile-app';
import { todayIn } from '../../mobile-business/src/day';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
async function owner(page: Page) {
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, url());
  const sample = tab(page, pl.navigation.calendar).getByText(pl.navigation.calendar);
  await doubleText(page, sample);
}
async function doubleText(page: Page, sample: Locator) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}
test.afterEach(async ({ page }) => {
  expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([
    320, 320,
  ]);
});

const longName = 'KoloryzacjaWielowymiarowaZModelowaniem';
async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
}
test('morning notice opens a readable day', async ({ page }) => {
  await owner(page);
  const date = todayIn(); // The plan of a day is news on that day only.
  const n = pl.notifications;
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({
      json: [
        {
          id: 'summary',
          organizationId: 'org',
          type: 'summary.morning',
          read: true,
          data: { locationId: 'loc', date, summary: { visits: 1 } },
        },
      ],
    }),
  );
  await page.route('**' + auditBase + '/calendar?from=' + date + '&to=' + date, (route) =>
    route.fulfill({
      json: {
        location: { timezone: 'UTC' },
        appointments: [
          {
            id: 'one',
            date,
            time: '10:00',
            start: date + 'T10:00Z',
            end: date + 'T11:00Z',
            service: { name: longName },
            customer: { name: 'Eva Aleksandra Kowalska-Wiśniewska' },
          },
        ],
      },
    }),
  );
  await openBusinessMenu(page, n.open);
  const summary = page.getByRole('button', { name: new RegExp(n.alerts.morning) });
  await fits(page.getByRole('heading', { name: n.title, exact: true }));
  await fits(summary);
  await summary.click();
  const visit = page.getByRole('button', { name: /Eva/ });
  await fits(visit);
  await expect(visit).toContainText(longName);
  await fits(button(page, n.back));
  await button(page, n.back).click();
  await expect(summary).toBeVisible();
});

test('history keeps long entries readable across pages', async ({ page }) => {
  await owner(page);
  const h = pl.history;
  await page.route('**/v1/organizations/org/audit-log*', (route) => {
    const older = new URL(route.request().url()).searchParams.get('before') === 'cursor';
    return route.fulfill({
      json: {
        items: [
          {
            id: older ? 'two' : 'one',
            action: 'service.created',
            entityName: longName,
            actor: { name: older ? 'Katarzyna Nowak' : 'Anna Kowalska-Wiśniewska' },
            at: '2026-12-15T10:00:00Z',
          },
        ],
        next: older ? null : 'cursor',
      },
    });
  });
  await openBusinessMenu(page, h.open);
  await fits(page.getByRole('listitem', { name: new RegExp(longName) }));
  await fits(button(page, h.more));
  await button(page, h.more).click();
  await fits(page.getByRole('listitem', { name: /Katarzyna/ }));
  await expect(button(page, h.more)).toHaveCount(0);
});

for (const required of [false, true])
  test(
    required ? 'required settlement leaves only the way out' : 'end of shift can be put off',
    async ({ page }) => {
      const date = '2026-12-17',
        today = '2026-12-18';
      await page.clock.setFixedTime(new Date(required ? today + 'T07:00Z' : date + 'T18:30Z'));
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
            settle: { date, staffId: 'staff', required, missing: 123, missingGrosze: 12345678 },
          },
        });
      });
      await openAuditSalon(page, url());
      const w = pl.reminder;
      const label = required ? w.open : w.now;
      const action = button(page, label);
      await doubleText(page, action.getByText(label));
      await fits(action);
      for (const text of [
        required ? 'Rozlicz 17 grudnia' : w.title,
        required ? w.markAll : w.mark,
        pl.accounting.missing,
        '123 wizyty',
        /^123[\s\u200b]*456,78[\s\u200b]*zł$/,
      ])
        await fits(page.getByText(text, { exact: true }));
      const later = button(page, w.later);
      if (required) {
        await expect(later).toHaveCount(0);
        await fits(button(page, pl.signOut));
        return;
      }
      await fits(later);
      await later.click();
      await expect(action).toHaveCount(0);
      await fits(button(page, w.settle));
    },
  );
