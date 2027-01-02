import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessMenu, openBusinessTeamHours, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const org = '**/v1/organizations/org';
const z = pl.team;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('owner corrects an invitation and retries once with the selected role', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: [] }));
      await page.route(org + '/members', (route) => route.fulfill({ json: [] }));
      const writes: unknown[] = [];
      await page.route(org + '/invitations', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: [] });
        writes.push(route.request().postDataJSON());
        return writes.length === 1
          ? route.abort('connectionreset')
          : route.fulfill({ status: 201, json: {} });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, pl.businessMenu.teamAndHours);
      const empty = page.getByText(z.none, { exact: true });
      await expect(empty).toBeVisible();
      const fontSize = () => empty.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const initial = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(initial * 1.3, 1);
      await expectAuditTextFits(empty);
      await button(page, z.newPerson).click();
      const email = page.getByRole('textbox', { name: z.email, exact: true });
      const phone = page.getByRole('textbox', { name: z.phone, exact: true });
      const manager = button(page, z.roles.manager);
      const send = button(page, z.send);
      for (const control of [email, phone, manager, send]) {
        const bounds = await control.boundingBox();
        expect(bounds!.width).toBeGreaterThanOrEqual(44);
        expect(bounds!.height).toBeGreaterThanOrEqual(44);
      }
      await email.fill('wrong');
      await send.click();
      await expect(email).toHaveAccessibleDescription('! ' + z.problem.email);
      expect(writes).toEqual([]);
      await email.fill('mb@example.test');
      await phone.fill('+48600100200');
      await manager.click();
      await send.evaluate((node: HTMLElement) => {
        node.click();
        node.click();
      });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(email).toHaveValue('mb@example.test');
      await expect(phone).toHaveValue('+48600100200');
      await expect(manager).toHaveAttribute('aria-pressed', 'true');
      const body = {
        email: 'mb@example.test',
        phone: '+48600100200',
        role: 'manager',
        locationIds: ['loc'],
        locale: 'pl',
      };
      expect(writes).toEqual([body]);
      await send.click();
      await expect(page.getByRole('status')).toContainText('mb@example.test');
      expect(writes).toEqual([body, body]);
      expect(
        await page.evaluate(() =>
          Object.keys(localStorage).filter((key) => key.includes('.team.')),
        ),
      ).toEqual([]);
    });

    test('owner confirms removal of a single specialist with a long name', async ({ page }) => {
      const name = 'Aleksandra Katarzyna Kowalska-Wiśniewska Nowakowska';
      const member = {
        membershipId: 'member',
        role: 'staff',
        locationIds: ['loc'],
        user: { id: 'person', name, email: 'mb@example.test' },
      };
      let removed = 0;
      await installAuditSession(page, 'owner');
      await page.route('**' + auditBase + '/staff', (route) =>
        route.fulfill({
          json: [
            { id: 'staff', active: true, displayName: name, userId: removed ? null : 'person' },
          ],
        }),
      );
      await page.route(org + '/members', (route) =>
        route.fulfill({ json: removed ? [] : [member] }),
      );
      await page.route(org + '/invitations', (route) => route.fulfill({ json: [] }));
      await page.route(org + '/members/member', (route) => {
        expect(route.request().method()).toBe('DELETE');
        removed++;
        return route.fulfill({ status: 204 });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, pl.businessMenu.teamAndHours);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await expectAuditTextFits(page.getByText(name, { exact: true }));
      await button(page, name).click();
      await button(page, z.access).click();
      const remove = button(page, z.remove + ': ' + name);
      await remove.click();
      await button(page, z.no).click();
      expect(removed).toBe(0);
      await remove.click();
      await expectAuditTextFits(
        page.getByText(z.removeConfirm.replace('{name}', name), { exact: true }),
      );
      await button(page, z.yes).click();
      await expect(page.getByText(z.noAccount, { exact: true })).toBeVisible();
      expect(removed).toBe(1);
    });
  });
}

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('manager invites specialists only and sees translated fields', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'manager');
      for (const key of ['members', 'invitations'])
        await page.route(org + '/' + key, (route) => route.fulfill({ json: [] }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(page, t.businessMenu.teamAndHours).click();
      await expect(page.getByText('Anna', { exact: true })).toBeVisible();
      await button(page, t.team.newPerson).click();
      await expect(page.getByRole('textbox', { name: t.team.email, exact: true })).toBeVisible();
      await expect(button(page, t.team.roles.manager)).toHaveCount(0);
      await expect(button(page, t.team.send)).toBeVisible();
    });
  });
}

test('staff with roster permission sees names without reading account data', async ({ page }) => {
  const restricted: string[] = [];
  await installAuditSession(page, 'staff', { manageTeam: true });
  await page.route(/\/org\/(members|invitations)$/, (route) => {
    restricted.push(route.request().url());
    return route.fulfill({ status: 403, json: {} });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await expect(page.getByText('Anna', { exact: true })).toBeVisible();
  await expect(button(page, z.newPerson)).toHaveCount(0);
  await expect(page.getByRole('button')).toHaveText([pl.team.back, pl.schedule.teamOpen]);
  expect(restricted).toEqual([]);
});

test('hiding a specialist requires saving the profile and updates the team roster', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const list = '**' + auditBase + '/staff';
  let staff = {
    id: 'staff',
    displayName: 'Anna',
    active: true,
    userId: null,
    specialties: [],
    serviceIds: [],
    bio: null,
    customSpecialty: null,
    sortOrder: 0,
    version: 1,
  };
  let writes = 0;
  await page.route(list, (route) => route.fulfill({ json: [staff] }));
  await page.route(list + '/staff', (route) => {
    expect(route.request().postDataJSON()).toEqual({ active: false, version: 1 });
    writes++;
    staff = { ...staff, active: false, version: 2 };
    return route.fulfill({ json: staff });
  });
  await page.route(list + '/staff/working-hours', (route) =>
    route.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
  );
  await page.route(list + '/staff/time-off', (route) => route.fulfill({ json: [] }));
  for (const key of ['members', 'invitations'])
    await page.route(org + '/' + key, (route) => route.fulfill({ json: [] }));
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await button(page, 'Anna').click();
  const p = pl.staffProfile;
  const toggle = page.getByRole('switch', { name: p.active, exact: true });
  await button(page, p.edit).click();
  const accessHint = page.getByText(p.activeAccessHint, { exact: true });
  await expectAuditTextFits(accessHint);
  await toggle.click();
  await expectAuditTextFits(accessHint);
  await button(page, p.cancel).click();
  expect(writes).toBe(0);
  await button(page, p.edit).click();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await button(page, p.save).click();
  await expect(page.getByText(p.saved, { exact: true })).toBeVisible();
  expect(writes).toBe(1);
  await page.reload();
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await expect(page.getByText(z.none, { exact: true })).toBeVisible();
  await expect(page.getByText('Anna', { exact: true })).toHaveCount(0);
});

test('cancelling a failed invitation clears its error and contact details', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route(org + '/members', (route) => route.fulfill({ json: [] }));
  await page.route(org + '/invitations', (route) =>
    route.request().method() === 'POST'
      ? route.abort('connectionreset')
      : route.fulfill({ json: [] }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, z.newPerson).click();
  const email = page.getByRole('textbox', { name: z.email, exact: true });
  await email.fill('cancel@example.test');
  await button(page, z.send).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await button(page, z.cancel).click();
  await expect(button(page, z.newPerson)).toBeVisible();
  await expect(email).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText([pl.offline.title]);
  expect(
    await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('.team.'))),
  ).toEqual([]);
  await button(page, z.newPerson).click();
  await expect(email).toHaveValue('');
});
