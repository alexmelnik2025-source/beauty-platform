import { expect, test, type Page } from '@playwright/test';
import type { MonthlyGoal, MyAnalysis } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { analysis, routeOwnerReports } from './my-analysis-fixture';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
const w = t.analysis;
test.use({ locale: 'pl-PL', isMobile: true, viewport: { width: 320, height: 740 } });

const path = '**' + auditBase + '/my-analysis';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
});

async function openOwn(page: Page) {
  await page.goto(preview());
  await openBusinessMenu(page, w.open);
}

test('a specialist reads their earnings and both windows, also at large text', async ({ page }) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.route(path, (route) => route.fulfill({ json: analysis }));
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(button(page, t.reports.open)).toBeVisible();
  await button(page, w.open).click();
  await expect(page.getByRole('heading', { name: w.open, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Twój zarobek w grudniu' })).toBeVisible();
  await expect(page.getByText(/^o 430\szł więcej niż do 27 listopada$/)).toBeVisible();
  for (const [label, amount] of [
    ['Grudzień, do dziś', '6 480'],
    ['Listopad, cały miesiąc', '7 120'],
    [w.services, '5 760'],
    [w.tips, '540'],
    [w.products, '180'],
  ]) {
    const name = new RegExp(`^${label} · ${amount!.replace(' ', '\\s')}\\szł$`);
    await expect(page.getByRole('group', { name })).toBeVisible();
  }

  const three = page.getByRole('radio', { name: w.within.three, exact: true });
  const six = page.getByRole('radio', { name: w.within.six, exact: true });
  await expect(three).toBeChecked();
  await expect(page.getByText('74%', { exact: true })).toBeVisible();
  await six.click();
  await expect(six).toBeChecked();
  await expect(three).not.toBeChecked();
  await expect(page.getByText('82%', { exact: true })).toBeVisible();
  await expect(page.getByText(/82 na 100 klientów wracają do Ciebie w ciągu 6/)).toBeVisible();

  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(page.getByText(/^6\s\u200b?480/).first());
  await expectAuditTextFits(page.getByRole('heading', { name: 'Twój zarobek w grudniu' }));
  await expectAuditTextFits(page.getByRole('radiogroup', { name: w.returning }));
  for (const row of await page.getByRole('group').all()) await expectAuditTextFits(row);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button(page, '‹ ' + t.navigation.more).click();
  await expect(button(page, w.open)).toBeVisible();
});

test('without the owner’s switch there is no row', async ({ page }) => {
  await installAuditSession(page, 'staff');
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(button(page, t.schedule.open)).toBeVisible();
  await expect(button(page, w.open)).toHaveCount(0);
});

test('a failed read can be repeated; no percent and few data are said plainly', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  const unset = { servicesGrosze: null, tipsGrosze: 0, productsGrosze: null, totalGrosze: 0 };
  const poor: MyAnalysis = {
    ...analysis,
    current: { ...analysis.current, ...unset },
    previousToDate: { ...analysis.previousToDate, ...unset },
    previous: { ...analysis.previous, ...unset },
    returning: [3, 6].map((months) => ({ months, clients: 4, returned: 2, percent: null })),
  };
  let reads = 0;
  await page.route(path, (route) =>
    ++reads === 1
      ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } })
      : reads === 2
        ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'x' } } })
        : route.fulfill({ json: poor }),
  );
  await openOwn(page);
  await expect(page.getByRole('alert')).toHaveText(t.error.generic);
  await button(page, t.retry).click();
  await expect(page.getByRole('alert')).toHaveText(w.denied);
  await button(page, t.retry).click();
  await expect(page.getByText(w.unknown, { exact: true })).toBeVisible();
  await expect(page.getByText(w.noRate, { exact: true })).toBeVisible();
  await expect(page.getByText(w.fewData, { exact: true })).toBeVisible();
  await expect(page.getByText(/%/)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the goal is set, reached, taken over from another phone and removed', async ({ page }) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  let goal: MonthlyGoal = { amountGrosze: null, version: 0 };
  await page.route(path, (route) => route.fulfill({ json: { ...analysis, goal } }));
  const writes: MonthlyGoal[] = [];
  await page.route(path + '/goal', (route) => {
    const body = route.request().postDataJSON() as MonthlyGoal;
    writes.push(body);
    if (body.version !== goal.version)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'VERSION_CONFLICT', message: 'x' } },
      });
    goal = { ...body, version: body.version + 1 };
    return route.fulfill({ json: goal });
  });
  await openOwn(page);
  const field = page.getByRole('textbox', { name: w.goal.title, exact: true });
  await button(page, w.goal.set).click();
  await field.fill('0');
  await button(page, w.goal.save).click();
  await expect(page.getByRole('alert')).toContainText(/od 1\szł do 10\s000\s000\szł/);
  await field.fill('8 000');
  await button(page, w.goal.save).click();
  await expect(page.getByText(/^Cel 8\s000\szł · zostało 1\s520\szł$/)).toBeVisible();

  // Another phone saved in the meantime: its goal is shown, not overwritten.
  goal = { amountGrosze: 600_000, version: 2 };
  await button(page, w.goal.edit).click();
  await expect(field).toHaveValue('8000');
  await field.fill('9000');
  await button(page, w.goal.save).click();
  await expect(page.getByRole('alert')).toHaveText(w.goal.conflict);
  await expect(page.getByText(/^Cel osiągnięty · 6\s000\szł$/)).toBeVisible();

  await button(page, w.goal.edit).click();
  await button(page, w.goal.remove).click();
  await expect(button(page, w.goal.set)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(writes).toEqual([
    { amountGrosze: 800_000, version: 0 },
    { amountGrosze: 900_000, version: 1 },
    { amountGrosze: null, version: 2 },
  ]);
});

test('the owner opens any specialist from the team and only reads the goal', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await routeOwnerReports(page, [{ id: 'ewa', name: 'Ewa' }]);
  const asked: (string | null)[] = [];
  await page.route(path + '?*', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('staffId'));
    return route.fulfill({
      json: { ...analysis, own: false, goal: { amountGrosze: 800_000, version: 1 } },
    });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(button(page, w.open)).toHaveCount(0);
  await openBusinessMenu(page, t.reports.open);
  await page.getByTestId('report-open-team').click();
  await button(page, `${w.ofPerson}: Anna`).click();
  await expect(page.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Zarobek w grudniu' })).toBeVisible();
  await expect(page.getByText(/wracają do tego specjalisty/)).toBeVisible();
  await expect(page.getByText(/Twój|Ciebie/)).toHaveCount(0);
  await expect(page.getByText(/^Cel 8\s000\szł/)).toBeVisible();
  await expect(button(page, w.goal.edit)).toHaveCount(0);

  // Back to the team; a specialist without visits in the period is there too.
  await button(page, '‹ Zespół').click();
  await button(page, `${w.ofPerson}: Ewa`).click();
  await expect(page.getByRole('heading', { name: 'Ewa', exact: true })).toBeVisible();
  expect(asked).toEqual(['staff', 'ewa']);
});
