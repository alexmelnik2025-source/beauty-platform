import { expect, test, type Page } from '@playwright/test';
import type { SalonDayPlan, SalonPlanSettings } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { salonPlanWords } from '../../mobile-business/src/salonPlanWords';
import { calendarHeaderWords } from '../../mobile-business/src/screens/calendarHeaderWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

/** N34: the plan of the day and the owner's goals (docs/vibni/kalendar-3-mesyac-celi.png). */
const preview = useAuditPreview();
const date = '2027-01-02';
const t = DICTIONARIES.pl;
const w = salonPlanWords.pl;
const names = ['Ilian', 'Alex', 'Ilya', 'Nazar', 'Max'];
const people = names.map((displayName, i) => ({
  id: 's' + i,
  displayName,
  sortOrder: i,
  active: true,
  userId: i === 0 ? 'user' : null,
  locationId: 'loc',
  serviceIds: [],
}));
const numbers: readonly (readonly [number, number, number])[] = [
  [100_000, 110_000, 66_000],
  [100_000, 88_000, 44_000],
  [100_000, 100_000, 50_000],
  [100_000, 94_000, 60_000],
  [50_000, 48_000, 0],
];
const plan = (role: 'owner' | 'staff', visible = true): SalonDayPlan => {
  const shown = role === 'owner' ? numbers : numbers.slice(0, 1);
  const sum = (i: 0 | 1 | 2) => shown.reduce((all, row) => all + row[i], 0);
  return {
    date,
    today: date,
    currency: 'PLN',
    scope: role === 'owner' ? 'location' : 'own',
    visible,
    targetGrosze: visible ? sum(0) : null,
    bookedGrosze: visible ? sum(1) : 0,
    earnedGrosze: visible ? sum(2) : 0,
    visits: visible ? shown.length : 0,
    staff: visible
      ? shown.map(([targetGrosze, bookedGrosze, earnedGrosze], i) => ({
          id: 's' + i,
          displayName: names[i]!,
          start: i === 4 ? 840 : 600,
          end: 1080,
          targetGrosze,
          bookedGrosze,
          earnedGrosze,
          visits: 1,
        }))
      : [],
  };
};

async function open(page: Page, role: 'owner' | 'staff', size: number, answer: () => SalonDayPlan) {
  await installAuditSession(page, role);
  await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'pl'));
  await page.clock.setFixedTime(new Date(date + 'T13:20:00Z'));
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: people }));
  await page.route('**' + auditBase + '/reports/plan?*', (r) => r.fulfill({ json: answer() }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const from = new URL(r.request().url()).searchParams.get('from')!;
    return r.fulfill({
      json: {
        from,
        to: from,
        staff: people.map((p) => ({
          ...p,
          days: [{ date: from, intervals: [{ start: '10:00', end: '18:00' }] }],
        })),
        appointments: [],
        blocks: [],
        timeOff: [],
        location: { timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
      },
    });
  });
  await page.goto(preview());
  await expect(page.getByTestId('calendar-columns')).toBeVisible();
  if (size > 100)
    await page.addStyleTag({ content: `* { -webkit-text-size-adjust: ${size}% !important }` });
}
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

for (const [width, size] of [
  [390, 100],
  [320, 200],
] as const)
  test.describe(`${width} px, text ${size} %`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });

    test('the owner reads the plan of the day and changes the goals', async ({ page }) => {
      let settings: SalonPlanSettings = {
        version: 2,
        today: date,
        from: '2026-12-01',
        currency: 'PLN',
        fullDayMinutes: 480,
        amountGrosze: 100_000,
        staff: people.map((p, i) => ({
          id: p.id,
          displayName: p.displayName,
          amountGrosze: i === 0 ? 130_000 : null,
        })),
        staffSeesOwn: true,
        staffSeesAll: false,
      };
      const saved: unknown[] = [];
      await open(page, 'owner', size, () => plan('owner'));
      await page.route('**' + auditBase + '/reports/plan-settings', async (r) => {
        if (r.request().method() === 'PUT') {
          const body = r.request().postDataJSON();
          saved.push(body);
          settings = {
            ...settings,
            ...body,
            version: 3,
            staff: settings.staff.map((p) => ({
              ...p,
              amountGrosze:
                body.staff.find((s: { id: string }) => s.id === p.id)?.amountGrosze ?? null,
            })),
          };
        }
        await r.fulfill({ json: settings });
      });
      const bar = page.getByTestId('calendar-summary');
      await expect(bar).toContainText(/2\s200 z 4\s500\szł/);
      await expectAuditTextFits(bar);
      await page.getByTestId('calendar-summary-action').click();
      const row = page.getByTestId('day-plan-open');
      await expect(row).toHaveAccessibleName(/^Plan na dziś: 2\s200 z 4\s500\szł$/);
      await expectAuditTextFits(row);
      await row.click();

      const screen = page.getByTestId('day-plan-screen');
      await expect(screen.getByRole('heading', { name: w.today })).toBeVisible();
      await expect(screen.getByTestId('day-plan-s0')).toContainText(
        /Ilian 10–18.*plan jest.*zarobione 660 · zapisane 1\s100 · cel 1\s000\szł/,
      );
      await expect(screen.getByTestId('day-plan-s1')).toContainText(/brakuje 120\szł/);
      await expect(screen.getByTestId('day-plan-s4')).toContainText(/Max 14–18.*brakuje 20\szł/);
      await expectAuditTextFits(screen);
      await fits(page, width);
      await page.screenshot({ path: test.info().outputPath('plan.png') });

      await page.getByTestId('day-plan-goals').click();
      const goals = page.getByTestId('salon-goals');
      await expect(goals.getByTestId('goal-full-day')).toHaveAccessibleName(
        /^Pełny dzień, 8 godz\., 1\s000\szł$/,
      );
      await expect(goals).toContainText(/4 godz\. = 500\szł/);
      await expectAuditTextFits(goals);
      await fits(page, width);
      await page.screenshot({ path: test.info().outputPath('goals.png') });
      await expect(page.getByRole('button', { name: t.settings.save, exact: true })).toHaveCount(0);

      await goals.getByTestId('goal-full-day').click();
      await page.getByTestId('goal-amount').fill('1200,50');
      await expectAuditTextFits(page.getByRole('button', { name: w.apply, exact: true }));
      await page.waitForTimeout(400); // The sheet slides up.
      await page.screenshot({ path: test.info().outputPath('amount.png') });
      await page.getByRole('button', { name: w.apply, exact: true }).click();
      await goals.getByTestId('goal-add').click();
      await page.getByRole('button', { name: 'Max', exact: true }).click();
      await page.getByTestId('goal-amount').fill('600');
      await page.getByRole('button', { name: w.apply, exact: true }).click();
      await goals.getByTestId('goal-from').click();
      await page.getByTestId('pick-2027-01-11').click();
      await goals.getByRole('switch', { name: w.seesAll }).click();
      await fits(page, width);
      await page.getByRole('button', { name: t.settings.save, exact: true }).click();
      await expect(goals.getByRole('status')).toHaveText(t.salon.saved);
      expect(saved).toEqual([
        {
          version: 2,
          from: '2027-01-11',
          fullDayMinutes: 480,
          amountGrosze: 120_050,
          staff: [
            { id: 's0', amountGrosze: 130_000 },
            { id: 's4', amountGrosze: 60_000 },
          ],
          staffSeesOwn: true,
          staffSeesAll: true,
        },
      ]);
      await page.getByTestId('salon-goals-back').click();
      await expect(screen).toBeVisible();
      await page.getByTestId('day-plan-back').click();
      await expect(
        page.getByTestId('day-summary-screen').getByRole('heading', { level: 1 }).first(),
      ).toBeVisible();
      await expect(row).toBeVisible();
    });

    test('a specialist sees only what the owner allowed', async ({ page }) => {
      let visible = true;
      await open(page, 'staff', size, () => plan('staff', visible));
      const bar = page.getByTestId('calendar-summary');
      await expect(bar).toContainText(/660 z 1\s000\szł/);
      await page.getByTestId('calendar-summary-action').click();
      await page.getByTestId('day-plan-open').click();
      const screen = page.getByTestId('day-plan-screen');
      await expect(screen.getByTestId('day-plan-s0')).toBeVisible();
      await expect(screen.getByTestId('day-plan-s1')).toHaveCount(0);
      await expect(page.getByTestId('day-plan-goals')).toHaveCount(0);
      await expectAuditTextFits(screen);
      await fits(page, width);

      visible = false;
      await page.reload();
      await expect(page.getByTestId('calendar-columns')).toBeVisible();
      await expect(bar).not.toContainText('zł');
      await page.getByTestId('calendar-summary-action').click();
      await expect(page.getByTestId('day-summary-screen')).toBeVisible();
      await expect(page.getByTestId('day-plan-open')).toHaveCount(0);
    });
  });

test('an owner without goals is offered to set them, and a failed read can be retried', async ({
  page,
}) => {
  await open(page, 'owner', 100, () => ({
    ...plan('owner'),
    targetGrosze: null,
    staff: plan('owner').staff.map((row) => ({ ...row, targetGrosze: null })),
  }));
  await page.route('**' + auditBase + '/reports/plan-settings', (r) =>
    r.fulfill({ status: 500, json: { code: 'INTERNAL' } }),
  );
  await page.getByTestId('calendar-summary-action').click();
  await page.getByRole('button', { name: w.set, exact: true }).click();
  await expect(page.getByRole('button', { name: t.retry, exact: true })).toBeVisible();
  await expect(page.getByTestId('salon-goals-back')).toHaveAccessibleName(
    calendarHeaderWords.pl.title,
  );
  await page.getByTestId('salon-goals-back').click();
  await expect(page.getByTestId('day-plan-open')).toBeVisible();
});
