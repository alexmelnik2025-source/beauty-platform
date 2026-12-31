import { expect, test, type Page } from '@playwright/test';
import {
  createSalon,
  fillSalon,
  inviteStaff,
  LONG_WORD,
  signInCabinet,
  tabTo,
  walkScreens,
  warsawDay,
  type WebSalon,
} from './web-salon';

/** J085: services, the team, its hours and its rights. */
let salon: WebSalon;
let kasia: { email: string; password: string };
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  const { long } = await fillSalon(salon);
  await salon.post(`${salon.base}/staff/${long.id}/time-off`, {
    start: warsawDay(7) + 'T08:00',
    end: warsawDay(8) + 'T20:00',
    note: 'x'.repeat(200),
  });
  await salon.put(`${salon.base}/staff/${long.id}/working-hours/overrides/${warsawDay(9)}`, {
    intervals: [{ start: '10:00', end: '12:00' }],
  });
  await salon.post(`${salon.org}/staff-categories`, { name: 'c'.repeat(60) });
  await salon.post(`${salon.base}/service-categories`, { name: 'g'.repeat(60) });
  await salon.post(`${salon.org}/invitations`, {
    email: `${'waiting.for.an.answer.'.repeat(2)}${Date.now()}@example.com`,
    role: 'manager',
    locationIds: [(await salon.get<{ id: string }[]>(`${salon.org}/locations`))[0]!.id],
  });
  kasia = await inviteStaff(request, salon, long.id);
});
const sheet = (page: Page) => page.getByRole('dialog').last();

test('J085: every screen of services, team and rights fits in four languages', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const page = await signInCabinet(browser, salon);
  const services = '/app/services';
  const team = '/app/team';
  const broken = await walkScreens(page, [
    { name: 'j085 services', path: services, see: () => 'Free consultation' },
    {
      name: 'j085 service',
      path: services,
      press: () => [/^Premium/],
      see: (t) => t.services.whoPerforms,
    },
    {
      name: 'j085 new service',
      path: services,
      press: (t) => [`+ ${t.services.add}`, t.common.save],
      see: (t) => t.onboarding.fieldRequired,
    },
    { name: 'j085 team', path: team, see: () => LONG_WORD },
    {
      name: 'j085 person',
      path: team,
      press: () => [new RegExp('^' + LONG_WORD)],
      see: (t) => t.team.timeOff,
    },
    {
      name: 'j085 new person',
      path: team,
      press: (t) => [`+ ${t.team.addStaff}`, t.common.save],
      see: (t) => t.team.services,
    },
    {
      name: 'j085 access',
      path: team,
      press: (t) => [t.team.tabAccess],
      see: () => 'c'.repeat(60),
    },
    {
      name: 'j085 invite',
      path: team,
      press: (t) => [t.team.tabAccess, `+ ${t.team.invite}`, t.team.invite],
      see: (t) => t.team.inviteEmail,
    },
    {
      name: 'j085 category',
      path: team,
      press: (t) => [t.team.tabAccess, `+ ${t.team.addCategory}`],
      see: (t) => t.team.categoryName,
    },
    {
      name: 'j085 rights',
      path: team,
      press: (t) => [t.team.tabAccess, new RegExp(t.team.defaultPerms)],
      see: (t) => t.team.accessLevel,
    },
  ]);
  expect(broken).toEqual([]);
});

test('J085: a specialist sees their own hours, and only what their rights allow', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await signInCabinet(browser, kasia);
  const broken = await walkScreens(page, [
    {
      name: 'j085 own calendar',
      path: `/app/calendar?date=${warsawDay(1)}`,
      see: () => '10:00–11:30',
    },
    { name: 'j085 own schedule', path: '/app/schedule', see: () => '10:00–12:00' },
    { name: 'j085 own more', path: '/app/more', see: (t) => t.more.schedule },
  ]);
  expect(broken).toEqual([]);
});

test('J085: a service is added and hours are changed with the keyboard at 320 px', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/pl/app/services');
  await tabTo(page, page.getByRole('button', { name: /Dodaj usługę/ }).first());
  await page.keyboard.press('Enter');
  await tabTo(page, sheet(page).getByLabel('Nazwa'));
  await page.keyboard.type('Keyboard cut');
  await tabTo(page, sheet(page).getByLabel(/^Cena/).first());
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Keyboard cut/ })).toBeVisible();

  await page.goto('/pl/app/team');
  await tabTo(page, page.getByRole('button', { name: /^Anna/ }), 80);
  await page.keyboard.press('Enter');
  const save = sheet(page).getByRole('button', { name: 'Zapisz', exact: true }).last();
  await tabTo(page, save, 200);
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Anna/ })).toBeFocused();
});
