import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-business/src/i18n';
import { dayTitle } from '../../mobile-business/src/day';
import { saveVisitLabel } from '../../mobile-business/src/screens/visitPrimaryAction';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openDetails, openNewClient } from './new-visit';
import { openWeek } from './calendar-panel';

const preview = useAuditPreview();
const date = '2026-12-31';
const displayName = 'Aleksandra Konstantynopolitańska-Kowalska';
const staff = {
  id: 'staff',
  displayName,
  active: true,
  locationId: 'loc',
  userId: 'user',
  serviceIds: ['cut'],
  sortOrder: 0,
};
async function target(button: Locator) {
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}
for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    test.describe(locale + ' ' + width + 'px 130%', () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 760 } });
      test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date(date + 'T08:00:00+01:00'));
      });
      const role =
        width === 320 ? 'owner' : locale === 'pl' || locale === 'uk' ? 'staff' : 'manager';
      test(role + ' keeps the selected day across New Year', async ({ page }) => {
        await installAuditSession(page, role);
        await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [staff] }));
        await page.route('**' + auditBase + '/calendar?*', (r) => {
          const params = new URL(r.request().url()).searchParams;
          const from = params.get('from')!,
            to = params.get('to')!;
          const shifts =
            from <= date && to >= date
              ? [{ date, intervals: [{ start: '09:00', end: '19:00' }] }]
              : [];
          return r.fulfill({
            json: {
              from,
              to,
              staff: [{ ...staff, days: shifts }],
              location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
              appointments: [],
              blocks: [],
              timeOff: [],
            },
          });
        });
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust:130% !important }' });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const header = page
          .getByTestId('calendar-column-staff')
          .getByRole('button', { name: /Aleksandra/ });
        await target(header);
        await expect(header).toHaveAccessibleName(new RegExp(displayName));
        await header.click();
        await expect(header).toHaveAttribute('aria-expanded', 'true');
        expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
          1,
        );
        await openWeek(page);
        await button(t.week.open).click();
        const day = page.getByTestId('load-day-2027-01-01');
        await target(day);
        await expect(page.getByTestId('load-day-' + date)).toHaveAccessibleName(/0%/);
        const range = page.getByLabel(
          dayTitle('2026-12-28', locale) + ' – ' + dayTitle('2027-01-03', locale),
          { exact: true },
        );
        await expectAuditTextFits(range);
        const title = page.getByRole('heading', { name: t.week.open, exact: true });
        await expectAuditTextFits(title);
        const [left, dates, right] = await Promise.all([
          button(t.week.previous).boundingBox(),
          range.boundingBox(),
          button(t.week.next).boundingBox(),
        ]);
        const period = (await range.locator('..').boundingBox())!;
        for (const arrow of [left!, right!]) {
          expect(
            Math.abs(arrow.y + arrow.height / 2 - (period.y + period.height / 2)),
          ).toBeLessThanOrEqual(1);
        }
        expect(dates!.x).toBeGreaterThanOrEqual(left!.x + left!.width);
        expect(dates!.x + dates!.width).toBeLessThanOrEqual(right!.x);
        expect(dates!.y).toBeGreaterThan((await title.boundingBox())!.y);
        await expectAuditTextFits(page.getByText('2026–2027', { exact: true }));
        await expect(range).toHaveAccessibleDescription('2026–2027');
        await day.click();
        await openWeek(page);
        await expect(page.getByTestId('week-2027-01-01')).toBeVisible();
        await openWeek(page);
        await button(t.week.open).click();
        await button(t.week.month).click();
        await expect(page.getByTestId('load-day-2027-01-31')).toBeVisible();
        await day.click();
        await openWeek(page);
        await expect(page.getByTestId('week-2027-01-01')).toBeVisible();
        await expect(page.locator('body')).not.toContainText(/undefined|NaN|week\.[a-z]/);
      });
      test('combined filters, empty results and reset', async ({ page }) => {
        const c = t.clients;
        await installAuditSession(page, width === 320 ? 'manager' : 'owner');
        await page.route('**/organizations/org/customers?*', (r) =>
          r.fulfill({
            json: new URL(r.request().url()).searchParams.has('inactiveDays')
              ? []
              : [{ id: 'one', name: 'Anna Żak' }],
          }),
        );
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust:130% !important }' });
        await page.getByRole('tab', { name: c.open, exact: true }).click();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await button(c.filters + ' (0)').click();
        await page
          .getByRole('radio', { name: fill(c.inactiveDays, { days: '60' }), exact: true })
          .click();
        for (const name of [c.birthdays, c.consented, c.missed, c.once]) {
          const chip = page.getByRole('switch', { name });
          await target(chip);
          await chip.click();
          await expect(chip).toBeChecked();
        }
        await button(c.showResults + ' (0)').click();
        await expect(page.getByText(c.none, { exact: true })).toBeVisible();
        await expect(page.getByText(c.filtersHint, { exact: true })).toBeVisible();
        await button(c.filters + ' (5)').click();
        await button(c.clearFilters).click();
        await button(c.showResults + ' (1)').click();
        await expect(button(c.filters + ' (0)')).toBeVisible();
        await expect(page.getByText('Anna Żak', { exact: true })).toBeVisible();
      });
      test('keyboard, first invalid field and a single submission', async ({ page }) => {
        const n = t.newVisit;
        const priceGrosze = 12345678;
        await installAuditSession(page, 'owner');
        await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [staff] }));
        await page.route('**' + auditBase + '/services', (r) =>
          r.fulfill({
            json: [
              {
                id: 'cut',
                name: 'Cut',
                active: true,
                priceGrosze,
                durationMinutes: 30,
                sortOrder: 0,
                staffIds: ['staff'],
              },
            ],
          }),
        );
        await page.route('**' + auditBase + '/availability?*', (r) =>
          r.fulfill({
            json: {
              durationMinutes: 30,
              slots: [{ date, time: '10:00', start: date + 'T09:00:00Z', staffIds: ['staff'] }],
            },
          }),
        );
        await page.route('**/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
        let submissions = 0;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**' + auditBase + '/appointments', async (r) => {
          submissions++;
          await pending;
          await r.fulfill({ status: 409, json: { code: 'SLOT_TAKEN' } });
        });
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust:130% !important }' });
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        await button(t.day.actions).click();
        await button(n.title).click();
        await button(/^Cut ·/).click();
        await button('10:00').click();
        const field = (name: string) => page.getByLabel(name, { exact: true });
        const save = button(saveVisitLabel(n.save, priceGrosze, 'PLN', 'pl'));
        await openDetails(page, n);
        await field(n.email).focus();
        await page.setViewportSize({ width, height: 400 });
        await expect(field(n.email)).toBeInViewport({ ratio: 1 });
        await target(save);
        await expectAuditTextFits(save);
        await save.click();
        await expect(field(n.search)).toBeFocused();
        await expect(page.getByText('! ' + n.pickClient, { exact: true })).toBeInViewport({
          ratio: 1,
        });
        await expect(save).toBeInViewport({ ratio: 1 });
        await openNewClient(page, n, 'Anna');
        await field(n.phone).fill('600100200');
        try {
          await save.evaluate((el) => {
            (el as HTMLElement).click();
            (el as HTMLElement).click();
          });
          await expect.poll(() => submissions).toBe(1);
          await expect(save).toBeDisabled();
        } finally {
          release();
        }
        await expect(save).toBeEnabled();
        expect(submissions).toBe(1);
      });
    });
  }
