import { expect, test, type Locator, type Page } from '@playwright/test';
import type { StaffList, WorkingHours } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, openBusinessTeamHours, serveApp } from './mobile-app';
import { expectHours, hoursRow, setHours } from './schedule-form';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const s = pl.schedule;
const p = pl.staffProfile;
const staffList = '**' + auditBase + '/staff';
const staffPath = staffList + '/staff';
const emptyHours: WorkingHours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

async function expectTarget(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function pressTwice(control: Locator) {
  await control.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
}

async function mockSchedule(page: Page) {
  await page.route(staffPath + '/time-off', (route) => route.fulfill({ json: [] }));
  await page.route(staffPath + '/working-hours', (route) => route.fulfill({ json: emptyHours }));
}

test('staff with team access can read the roster without account-management requests', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { manageTeam: true });
  const restricted: string[] = [];
  await page.route(/\/org\/(members|invitations)$/, (route) => {
    restricted.push(route.request().url());
    return route.fulfill({ status: 403, json: {} });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  const name = page.getByText('Anna', { exact: true });
  await scaleAuditText(page, name);
  await expectAuditTextFits(name);
  await expect(page.getByRole('heading', { name: pl.team.specialists })).toBeVisible();
  await expect(page.getByRole('button')).toHaveText([pl.team.back, pl.schedule.teamOpen]);
  await expectTarget(button(page, pl.team.back));
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(restricted).toEqual([]);
});

test('a specialist without team rights sees only their read-only schedule', async ({ page }) => {
  await installAuditSession(page, 'staff');
  await mockSchedule(page);
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await expect(button(page, pl.businessMenu.teamAndHours)).toHaveCount(0);
  await expect(button(page, s.teamOpen)).toHaveCount(0);
  await button(page, s.open).click();
  await expect(page.getByText(s.readOnly, { exact: true })).toBeVisible();
  await expect(page.getByText(s.dayOff, { exact: true })).toHaveCount(7);
  await expect(page.getByText(s.noTimeOff, { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  for (const action of [s.saveWeek, s.likeMonday, s.breakAdd, s.absence, p.edit]) {
    await expect(button(page, action)).toHaveCount(0);
  }
});

test('weekly hours flag the invalid day and retry a failed midnight-boundary save once', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await mockSchedule(page);
  const writes: unknown[] = [];
  await page.route(staffPath + '/working-hours', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: emptyHours });
    const body = route.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1) return route.abort('connectionreset');
    return route.fulfill({ json: { ...emptyHours, weekly: body.days } });
  });
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await button(page, 'Anna').click();
  const day = 'poniedziałek';
  const monday = hoursRow(page, day);
  await scaleAuditText(page, page.getByText(s.week, { exact: true }));
  await setHours(page, 'wtorek', '00:00', '02:00');
  const save = button(page, s.saveWeek);
  await expectTarget(save);
  for (const [start, end] of [
    ['22:00', '02:00'],
    ['18:30', '18:00'],
  ] as const) {
    await setHours(page, day, start, end);
    await save.click();
    await expect(monday).toHaveAttribute('aria-invalid', 'true');
    await expect(monday).toHaveAccessibleDescription('! ' + fill(s.badHours, { day }));
    await expectAuditTextFits(page.getByRole('alert'));
  }
  expect(writes).toEqual([]);
  await setHours(page, day, '22:00', '24:00');
  await pressTwice(save);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expectHours(page, day, '22:00', '24:00');
  await expectHours(page, 'wtorek', '00:00', '02:00');
  expect(writes).toHaveLength(1);
  await save.click();
  await expect(page.getByText(s.weekSaved, { exact: true })).toBeVisible();
  const body = {
    days: [
      { weekday: 1, intervals: [{ start: '22:00', end: '24:00' }] },
      { weekday: 2, intervals: [{ start: '00:00', end: '02:00' }] },
    ],
  };
  expect(writes).toEqual([body, body]);
});

test('adding the first specialist puts a server validation error at the name field', async ({
  page,
}) => {
  await installAuditSession(page, 'manager');
  const created: StaffList = [];
  let posts = 0;
  await mockSchedule(page);
  await page.route(staffList, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: created });
    if (++posts === 1)
      return route.fulfill({
        status: 400,
        json: {
          error: {
            code: 'VALIDATION_ERROR',
            details: [{ path: 'displayName', message: 'invalid' }],
          },
        },
      });
    const { displayName } = route.request().postDataJSON();
    expect(displayName).toBe('Anna');
    created.push({
      id: 'staff',
      locationId: 'loc',
      displayName,
      handle: 'anna',
      skills: [],
      active: true,
      userId: null,
      specialties: [],
      serviceIds: [],
      languages: [],
      customSpecialty: null,
      photoUrl: null,
      sortOrder: 0,
      bio: null,
      version: 1,
      createdAt: '',
      updatedAt: '',
    });
    return route.fulfill({ status: 201, json: created[0] });
  });
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  const empty = page.getByText(s.noStaff, { exact: true });
  await scaleAuditText(page, empty);
  await expectAuditTextFits(empty);
  await button(page, p.add).click();
  const name = field(page, p.newName);
  const create = button(page, p.create);
  await create.click();
  await expect(name).toHaveAccessibleDescription('! ' + p.noName);
  expect(posts).toBe(0);
  await name.fill('Ann');
  await pressTwice(create);
  await expect(name).toHaveAccessibleDescription('! ' + pl.error.generic);
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveValue('Ann');
  expect(posts).toBe(1);
  await name.fill('Anna');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await create.click();
  await expect(
    page.getByRole('heading', { name: fill(s.staffTitle, { name: 'Anna' }) }),
  ).toBeVisible();
  expect(posts).toBe(2);
});

test('the profile keeps service edits on failure and retries only the unfinished change', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await mockSchedule(page);
  let staff = {
    id: 'staff',
    displayName: 'Anna',
    active: true,
    specialties: [],
    serviceIds: ['hidden'],
    customSpecialty: null,
    bio: null,
    version: 1,
    sortOrder: 0,
  };
  let renames = 0;
  let serviceWrites = 0;
  // The successful rename refreshes the roster even when the services PUT fails.
  // A successful GET means we're online again, so hold it through the offline checks.
  let reconnect!: () => void;
  const online = new Promise<void>((resolve) => (reconnect = resolve));
  await page.route(staffList, async (route) => {
    if (serviceWrites === 1) await online;
    await route.fulfill({ json: [staff] });
  });
  await page.route(staffPath, (route) => {
    renames++;
    expect(route.request().postDataJSON()).toEqual({ displayName: 'Anna K.', version: 1 });
    staff = { ...staff, displayName: 'Anna K.', version: 2 };
    return route.fulfill({ json: staff });
  });
  await page.route(staffPath + '/services', (route) => {
    expect(route.request().postDataJSON()).toEqual({ serviceIds: [] });
    if (++serviceWrites === 1) return route.abort('connectionreset');
    staff = { ...staff, serviceIds: [], version: 3 };
    return route.fulfill({ json: staff });
  });
  await page.route('**' + auditBase + '/services', (route) =>
    route.fulfill({
      json: [
        { id: 'hidden', name: 'Masaż', active: false },
        { id: 'other', name: 'Spa', active: false },
      ],
    }),
  );
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await button(page, 'Anna').click();
  await button(page, p.edit).click();
  await expect(page.getByRole('heading', { name: p.title, level: 2 })).toBeVisible();
  await scaleAuditText(page, page.getByText(p.servicesHint, { exact: true }));
  const hidden = page.getByRole('checkbox', { name: 'Masaż · ' + p.hidden, exact: true });
  await expectTarget(hidden);
  await expect(hidden).toBeChecked();
  await hidden.click();
  await expect(hidden).not.toBeChecked();
  await expect(page.getByText(p.noServices, { exact: true })).toBeVisible();
  await hidden.click();
  await expect(hidden).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Spa' })).toHaveCount(0);
  await hidden.click();
  const name = field(page, p.name);
  await name.fill('Anna K.');
  const save = button(page, p.save);
  await pressTwice(save);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(name).toHaveValue('Anna K.');
  await expect(hidden).not.toBeChecked();
  expect(serviceWrites).toBe(1);
  reconnect();
  await expect(page.getByTestId('offline-banner')).toBeHidden();
  await expect(page.getByRole('alert')).toHaveText(pl.error.network);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: p.saved })).toHaveText(p.saved);
  await expect(page.getByText(p.noServices, { exact: true })).toBeVisible();
  expect(renames).toBe(1);
  expect(serviceWrites).toBe(2);
});
