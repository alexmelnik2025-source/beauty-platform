import { expect, test, type Page } from '@playwright/test';
import type { MemberList, WorkingHours } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu, openBusinessTeamHours } from './mobile-app';
import { addBreak, expectHours, hoursRow, pickDay, saveDates, setHours } from './schedule-form';

/** Mocked. Rights: one level of three, rights set one by one are kept. Hours: picked, not typed. */
const url = useAuditPreview();
const org = '**/v1/organizations/org';
const staffPath = '**' + auditBase + '/staff/staff';
const r = pl.rights;
const s = pl.schedule;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const level = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

type Member = MemberList[number];
const person = (id: string, name: string, more: Partial<Member> = {}) =>
  ({
    membershipId: id,
    role: 'staff',
    access: 'specialist',
    status: 'active',
    locationIds: ['loc'],
    user: { id, name, email: id + '@example.com' },
    version: 1,
    staffCategoryId: null,
    overrides: {},
    permissions: {},
    ...more,
  }) as unknown as Member;

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

/** The rights screen with these people; returns the bodies of every save. */
async function openRights(page: Page, members: Member[], grants: string[] = []) {
  await installAuditSession(page, 'owner');
  const permissions = [
    'createOwnAppointments',
    'changeOwnAppointments',
    'viewClientContacts',
    'viewOwnEarnings',
  ].map((key, i) => ({ key, default: i < 2 }));
  const sections = ['manageShop', 'manageServices', 'manageTeam', 'viewReports', 'manageSettings'];
  const all = Object.fromEntries(
    [...permissions.map(({ key }) => key), ...sections, ...grants].map((key) => [key, true]),
  );
  await page.route(org + '/permissions', (route) =>
    route.fulfill({ json: { permissions, sections, me: { role: 'owner', permissions: all } } }),
  );
  await page.route(org + '/members', (route) => route.fulfill({ json: members }));
  for (const path of ['/invitations', '/staff-categories'])
    await page.route(org + path, (route) => route.fulfill({ json: [] }));
  const saves: unknown[] = [];
  await page.route(org + '/members/*/permissions', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    const body = route.request().postDataJSON();
    saves.push(body);
    const saved = { ...members.find((m) => m.membershipId === id)!, ...body };
    return route.fulfill({ json: { ...saved, version: body.version + 1 } });
  });
  await page.goto(url());
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, pl.navigation.more).click();
  await button(page, r.open).click();
  return saves;
}

test('one of three levels is chosen and only the chosen level is sent', async ({ page }) => {
  const saves = await openRights(page, [person('anna', 'Anna')]);
  await button(page, r.change + ': Anna').click();
  await expect(page.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await expect(level(page, r.levels.specialist)).toBeChecked();
  for (const name of Object.keys(r.levels) as (keyof typeof r.levels)[])
    await expect(page.getByText(r.levelHints[name], { exact: true })).toBeVisible();
  await expect(button(page, r.cancel)).toHaveCount(0);

  await level(page, r.levels.reception).click();
  await expect(level(page, r.levels.reception)).toBeChecked();
  // The reception has a fixed set of rights: nothing to set one by one.
  await expect(button(page, r.tune)).toHaveCount(0);
  await button(page, r.save).click();
  await expect(page.getByText(r.saved, { exact: true })).toBeVisible();
  await expect(page.getByText(r.levels.reception, { exact: true })).toBeVisible();
  expect(saves).toEqual([
    { version: 1, access: 'reception', staffCategoryId: null, overrides: {} },
  ]);
});

test('"Pro" opens nothing by itself; the owner opens each section', async ({ page }) => {
  const saves = await openRights(page, [person('anna', 'Anna')]);
  await button(page, r.change + ': Anna').click();
  await level(page, r.levels.specialist_pro).click();
  await expect(page.getByText(r.sections + ': ' + r.noSections, { exact: true })).toBeVisible();
  await button(page, r.tune).click();
  for (const box of await page.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
  await page.getByRole('checkbox', { name: pl.businessMenu.shop, exact: true }).click();
  await button(page, r.save).click();
  await expect(page.getByText(r.saved, { exact: true })).toBeVisible();
  expect(saves).toEqual([
    {
      version: 1,
      access: 'specialist_pro',
      staffCategoryId: null,
      overrides: { manageShop: true },
    },
  ]);
});

test('selling vouchers is given and taken back next to the level', async ({ page }) => {
  const saves = await openRights(page, [person('anna', 'Anna')], ['sellVouchers']);
  const sell = page.getByRole('checkbox', { name: r.names.sellVouchers, exact: true });
  await button(page, r.change + ': Anna').click();
  await expect(sell).not.toBeChecked();
  // Ticked and unticked: nothing to save.
  await sell.click();
  await sell.click();
  await expect(button(page, r.cancel)).toHaveCount(0);
  await sell.click();
  await level(page, r.levels.reception).click();
  await expect(sell).toBeChecked();
  await button(page, r.save).click();
  await expect(page.getByText(r.saved, { exact: true })).toBeVisible();

  await button(page, r.change + ': Anna').click();
  await expect(level(page, r.levels.reception)).toBeChecked();
  await sell.click();
  await button(page, r.save).click();
  await expect
    .poll(() => saves)
    .toEqual([
      {
        version: 1,
        access: 'reception',
        staffCategoryId: null,
        overrides: { sellVouchers: true },
      },
      { version: 2, staffCategoryId: null, overrides: { sellVouchers: false } },
    ]);
});

test('rights set one by one are shown as such and stay unless the owner changes them', async ({
  page,
}) => {
  const own = { viewClientContacts: true, createOwnAppointments: false };
  const saves = await openRights(page, [person('ola', 'Ola', { overrides: own })]);
  await expect(
    page.getByText(r.levels.specialist + ' · ' + r.custom, { exact: true }),
  ).toBeVisible();
  await button(page, r.change + ': Ola').click();
  const custom = level(page, r.custom);
  await expect(custom).toBeChecked();
  for (const name of Object.values(r.levels)) await expect(level(page, name)).not.toBeChecked();
  await expect(custom).toContainText(r.names.viewClientContacts + ' — ' + r.allow);
  await expect(custom).toContainText(r.names.createOwnAppointments + ' — ' + r.deny);

  // Saving without a change sends nothing.
  await button(page, r.save).click();
  await expect(page.getByText(r.nothing, { exact: true })).toBeVisible();
  expect(saves).toEqual([]);

  // A level tried by mistake is said to replace them, and they can be taken back.
  await button(page, r.change + ': Ola').click();
  await level(page, r.levels.specialist).click();
  await expect(page.getByText(r.replacesCustom, { exact: true })).toBeVisible();
  await custom.click();
  await expect(custom).toBeChecked();
  await expect(page.getByText(r.replacesCustom, { exact: true })).toHaveCount(0);
  await expect(button(page, r.cancel)).toHaveCount(0);

  await level(page, r.levels.specialist).click();
  await button(page, r.save).click();
  await expect(page.getByText(r.saved, { exact: true })).toBeVisible();
  expect(saves).toEqual([{ version: 1, staffCategoryId: null, overrides: {} }]);
});

const intervals = (...hours: string[]) =>
  hours.map((text) => ({ start: text.slice(0, 5), end: text.slice(6) }));

/** The specialist's schedule; returns the bodies of the weekly, one-day and time-off saves. */
async function openHours(page: Page, start: WorkingHours, role: 'owner' | 'manager' = 'owner') {
  let hours = start;
  const saves = { weeks: [] as unknown[], days: [] as unknown[], offs: [] as unknown[] };
  await page.clock.setFixedTime(new Date('2027-01-08T10:00:00Z'));
  await installAuditSession(page, role);
  for (const path of ['/members', '/invitations'])
    await page.route(org + path, (route) => route.fulfill({ json: [] }));
  await page.route(staffPath + '/working-hours', (route) => {
    if (route.request().method() === 'PUT') {
      const { days } = route.request().postDataJSON();
      saves.weeks.push(days);
      hours = { ...hours, weekly: days };
    }
    return route.fulfill({ json: hours });
  });
  await page.route(/\/staff\/staff\/working-hours\/.+/, (route) => {
    const body = route.request().postDataJSON();
    const date = new URL(route.request().url()).pathname.split('/').at(-1)!;
    saves.days.push({ date, ...body });
    hours = { ...hours, overrides: [...hours.overrides, { date, intervals: body.intervals }] };
    return route.fulfill({ json: hours });
  });
  await page.route(staffPath + '/time-off', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    const body = route.request().postDataJSON();
    saves.offs.push(body);
    return route.fulfill({
      json: { note: null, ...body, id: 'off', startsAt: body.start + 'Z', endsAt: body.end + 'Z' },
    });
  });
  await page.goto(url());
  await openBusinessTeamHours(page);
  await button(page, 'Anna').click();
  return saves;
}

const week: WorkingHours = {
  timezone: 'Europe/Warsaw',
  weekly: [
    { weekday: 1, intervals: intervals('10:00-14:00', '15:00-19:00') },
    { weekday: 2, intervals: intervals('09:00-17:00') },
    { weekday: 3, intervals: intervals('09:00-12:00', '12:30-17:00') },
  ],
  overrides: [{ date: '2027-01-20', intervals: intervals('12:00-16:00') }],
};

test('"like Monday" copies the hours to working days only and keeps breaks and exceptions', async ({
  page,
}) => {
  const saves = await openHours(page, week);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await button(page, s.likeMonday).click();
  for (const day of ['poniedziałek', 'wtorek', 'środa'])
    await expectHours(page, day, '10:00', '19:00');
  await expect(hoursRow(page, 'środa')).toContainText(s.break + ' 12:00–12:30');
  await expect(hoursRow(page, 'wtorek')).not.toContainText(s.break);
  for (const day of ['czwartek', 'piątek', 'sobota', 'niedziela'])
    await expect(hoursRow(page, day).getByRole('switch')).not.toBeChecked();
  expect(saves.weeks).toEqual([]);
  await button(page, s.saveWeek).click();
  await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
  expect(saves.weeks).toEqual([
    [
      { weekday: 1, intervals: intervals('10:00-14:00', '15:00-19:00') },
      { weekday: 2, intervals: intervals('10:00-19:00') },
      { weekday: 3, intervals: intervals('10:00-12:00', '12:30-19:00') },
    ],
  ]);
  // The special day is not touched.
  await expect(page.getByText('12:00–16:00', { exact: true })).toBeVisible();

  await button(page, s.saveWeek).click();
  await expect(page.getByText(r.nothing, { exact: true })).toBeVisible();
  expect(saves.weeks).toHaveLength(1);
});

test('"like Monday" says which day has a break that does not fit, and saves nothing', async ({
  page,
}) => {
  const saves = await openHours(page, {
    ...week,
    weekly: [
      { weekday: 1, intervals: intervals('13:00-19:00') },
      { weekday: 2, intervals: intervals('09:00-12:00', '12:30-17:00') },
    ],
  });
  await button(page, s.likeMonday).click();
  const tuesday = hoursRow(page, 'wtorek');
  await expect(tuesday).toHaveAttribute('aria-invalid', 'true');
  await expect(tuesday).toHaveAccessibleDescription('! ' + s.badHours.replace('{day}', 'wtorek'));
  await button(page, s.saveWeek).click();
  await expect(tuesday).toHaveAttribute('aria-invalid', 'true');
  expect(saves.weeks).toEqual([]);
  await button(page, s.breakRemove + ': wtorek 12:00–12:30').click();
  await expect(tuesday).toHaveAttribute('aria-invalid', 'false');
  await button(page, s.saveWeek).click();
  await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
  expect(saves.weeks).toEqual([
    [
      { weekday: 1, intervals: intervals('13:00-19:00') },
      { weekday: 2, intervals: intervals('13:00-19:00') },
    ],
  ]);
});

test('a break goes to the chosen days and must fit in their hours', async ({ page }) => {
  const saves = await openHours(page, week, 'manager');
  await addBreak(page, '08:00', '08:30');
  const form = hoursRow(page, s.break);
  await expect(form).toHaveAccessibleDescription(
    '! ' + s.badBreak.replace('{day}', 'poniedziałek'),
  );
  for (const day of ['poniedziałek', 'środa'])
    await page.getByRole('checkbox', { name: s.break + ': ' + day, exact: true }).click();
  await setHours(page, s.break, '13:00', '13:45');
  await button(page, s.breakSave).click();
  await expect(form).toHaveCount(0);
  await button(page, s.saveWeek).click();
  await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
  expect(saves.weeks).toEqual([
    [
      week.weekly[0],
      { weekday: 2, intervals: intervals('09:00-13:00', '13:45-17:00') },
      week.weekly[2],
    ],
  ]);
});

test('days off, a part of a day and other hours are picked in the month', async ({ page }) => {
  const saves = await openHours(page, week);
  await button(page, s.absence).click();
  await expect(button(page, s.save)).toBeDisabled();
  await expect(page.getByTestId('pick-2027-01-07')).toBeDisabled();
  for (const day of ['11', '15']) await pickDay(page, '2027-01-' + day);
  await expect(page.getByTestId('pick-2027-01-13')).toHaveAttribute('aria-pressed', 'true');
  await expect(saveDates(page)).toHaveText('Zapisz: 11–15 stycznia');
  await saveDates(page).click();
  await expect(page.getByText(s.added, { exact: true })).toBeVisible();
  expect(saves.offs).toEqual([
    { start: '2027-01-11T00:00', end: '2027-01-16T00:00', checkAppointments: true },
  ]);

  await button(page, s.absence).click();
  await page.getByRole('tab', { name: s.otherHours, exact: true }).click();
  // Tuesday starts from its usual hours.
  await pickDay(page, '2027-01-26');
  await expectHours(page, s.specialHours, '09:00', '17:00');
  await setHours(page, s.specialHours, '11:00', '15:30');
  await saveDates(page).click();
  await expect(page.getByText(s.specialSaved, { exact: true })).toBeVisible();
  expect(saves.days).toEqual([{ date: '2027-01-26', intervals: intervals('11:00-15:30') }]);
  await expect(page.getByText('11:00–15:30', { exact: true })).toBeVisible();
  expect(saves.weeks).toEqual([]);
});

for (const locale of ['pl', 'en', 'uk', 'ru'] as const)
  test.describe(locale, () => {
    test.use({ locale });
    test('both screens fit 320 px at 200% text', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const fits = async () => {
        for (const control of await page.locator('button, [role="button"], [role="radio"]').all())
          await expectAuditTextFits(control);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      };
      await page.addInitScript(() =>
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
          document.head.append(style);
        }),
      );
      await page.clock.setFixedTime(new Date('2027-01-08T10:00:00Z'));
      await installAuditSession(page, 'owner');
      const members = [person('anna', 'Anna', { overrides: { viewClientContacts: true } })];
      await page.route(org + '/members', (route) => route.fulfill({ json: members }));
      for (const path of ['/invitations', '/staff-categories'])
        await page.route(org + path, (route) => route.fulfill({ json: [] }));
      await page.route(staffPath + '/working-hours', (route) => route.fulfill({ json: week }));
      await page.route(staffPath + '/time-off', (route) => route.fulfill({ json: [] }));
      await page.goto(url());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(page, t.businessMenu.teamAndHours).click();
      await button(page, t.navigation.more).click();
      await button(page, t.rights.open).click();
      await button(page, t.rights.change + ': Anna').click();
      await expect(level(page, t.rights.custom)).toBeChecked();
      await fits();
      for (let step = 0; step < 2; step++) await button(page, t.rights.back).click();
      await button(page, t.schedule.teamOpen).click();
      await button(page, 'Anna').click();
      await expect(button(page, t.schedule.likeMonday)).toBeVisible();
      await fits();
      await button(page, t.schedule.absence).click();
      await pickDay(page, '2027-01-11', t);
      await fits();
    });
  });
