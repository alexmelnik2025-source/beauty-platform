import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

const org = '**/v1/organizations/org';
const location = org + '/locations/salon';
const salon = {
  id: 'salon',
  name: 'Salon DK',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (route) => route.fulfill({ json }));

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('beauty.business.refreshToken', 'dk-session'),
  );
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply(page, '**/v1/auth/refresh', { accessToken: 'dk-access', refreshToken: 'dk-session' });
  await reply(page, '**/v1/me', {
    user: { id: 'owner' },
    organizations: [{ id: 'org', name: salon.name, role: 'owner' }],
  });
  await reply(page, org + '/locations', [salon]);
  await reply(page, location + '/services', []);
});

test('cashback keeps the edited rate on return and saves the latest spending limit', async ({
  page,
}) => {
  const l = pl.loyalty;
  let program = { enabled: true, cashbackPercent: 5, spendPercent: 30, earnRules: [], version: 1 };
  const writes: unknown[] = [];
  await page.route(org + '/loyalty/program', (route) => {
    if (route.request().method() === 'PUT') {
      const change = route.request().postDataJSON();
      writes.push(change);
      program = { ...program, ...change, version: program.version + 1 };
    }
    return route.fulfill({ json: program });
  });
  await reply(page, org + '/loyalty/transactions?*', []);
  await reply(page, location + '/products', { products: [] });
  await page.goto(app.url);
  await openBusinessMenu(page, l.open);
  await button(page, 'Maks. część wizyty').click();
  const rate = page.getByLabel(l.cashback, { exact: true });
  await rate.fill('8');
  await button(page, l.back).click();
  program = { ...program, spendPercent: 45, version: 2 };
  await openBusinessMenu(page, l.open);
  await expect(rate).toHaveValue('8');
  await expect(page.getByLabel(l.spendCap)).toHaveValue('45');
  await button(page, l.rulesSave).click();
  await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
  expect(writes).toEqual([
    expect.objectContaining({ cashbackPercent: 8, spendPercent: 45, version: 2 }),
  ]);
  await button(page, l.back).click();
  program = { ...program, cashbackPercent: 9, version: 4 };
  await openBusinessMenu(page, l.open);
  await button(page, 'Maks. część wizyty').click();
  await expect(rate).toHaveValue('9');
});

test('team hours clears finished drafts and restores profile edits over current staff data', async ({
  page,
}) => {
  const p = pl.staffProfile;
  const s = pl.schedule;
  const member = {
    id: 'member',
    displayName: '',
    bio: '',
    active: true,
    specialties: [],
    customSpecialty: null,
    serviceIds: [],
    languages: [],
    photoUrl: null,
    version: 1,
    sortOrder: 0,
  };
  const team: (typeof member)[] = [];
  await page.route(location + '/staff', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: team });
    expect(route.request().method()).toBe('POST');
    const created = { ...member, ...route.request().postDataJSON() };
    team.push(created);
    return route.fulfill({ status: 201, json: created });
  });
  const profileUpdates: unknown[] = [];
  await page.route(location + '/staff/member', (route) => {
    expect(route.request().method()).toBe('PATCH');
    const change = route.request().postDataJSON();
    profileUpdates.push(change);
    const current = team[0]!;
    team[0] = { ...current, ...change, version: current.version + 1 };
    return route.fulfill({ json: team[0] });
  });
  await reply(page, location + '/staff/member/working-hours', {
    timezone: salon.timezone,
    weekly: [],
    overrides: [],
  });
  await reply(page, location + '/staff/member/time-off', []);

  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, s.teamOpen).click();
  await button(page, p.add).click();
  const newName = page.getByLabel(p.newName, { exact: true });
  await newName.fill('Pierwszy szkic');
  await button(page, s.back).click();
  await button(page, s.teamOpen).click();
  await expect(newName).toHaveValue('Pierwszy szkic');
  await button(page, p.cancel).click();
  await button(page, s.back).click();
  await button(page, s.teamOpen).click();
  await button(page, p.add).click();
  await expect(newName).toHaveValue('');
  await newName.fill('Kasia');
  await button(page, s.back).click();
  await button(page, s.teamOpen).click();
  await expect(newName).toHaveValue('Kasia');
  await button(page, p.create).click();
  await expect(
    page.getByRole('heading', { name: s.staffTitle.replace('{name}', 'Kasia') }),
  ).toBeVisible();
  expect(team.map((staff) => staff.displayName)).toEqual(['Kasia']);

  const bio = page.getByLabel(p.bio, { exact: true });
  const name = page.getByLabel(p.name, { exact: true });
  await button(page, p.edit).click();
  await expect(name).toHaveValue('Kasia');
  await bio.fill('Strzyżenie i koloryzacja');
  await button(page, s.back).click();
  await expect(button(page, 'Kasia')).toBeVisible();
  await button(page, s.back).click();
  const staff = team[0]!;
  staff.displayName = 'Katarzyna';
  staff.version++;
  await button(page, s.teamOpen).click();
  await button(page, p.add).click();
  await expect(newName).toHaveValue('');
  await button(page, p.cancel).click();

  await button(page, 'Katarzyna').click();
  await expect(name).toHaveValue('Katarzyna');
  await expect(bio).toHaveValue('Strzyżenie i koloryzacja');
  await button(page, p.save).click();
  await expect(page.getByText(p.saved, { exact: true })).toBeVisible();
  expect(profileUpdates).toEqual([{ bio: 'Strzyżenie i koloryzacja', version: 2 }]);
  await button(page, s.back).click();
  await expect(button(page, 'Katarzyna')).toBeVisible();
  team[0]!.bio = 'Nowy opis z salonu';
  team[0]!.version++;
  await button(page, 'Katarzyna').click();
  await button(page, p.edit).click();
  await expect(bio).toHaveValue('Nowy opis z salonu');
});
