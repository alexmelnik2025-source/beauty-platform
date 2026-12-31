import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

const org = '**/v1/organizations/org';
const guard = '**' + auditBase + '/cancellation-guard';
const levels = ['owner', 'manager', 'reception', 'specialist_pro', 'specialist'] as const;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const members = levels.map((access) => ({
  membershipId: access,
  access,
  role: access === 'owner' || access === 'manager' ? access : 'staff',
  status: 'active',
  locationIds: ['loc'],
  user: { id: access, name: access, email: access + '@example.com' },
  version: 1,
  staffCategoryId: null,
  permissions: {},
  overrides: access === 'specialist_pro' ? { manageSettings: true } : {},
}));
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

async function session(page: Page, level: (typeof levels)[number]) {
  const manages = level === 'owner' || level === 'manager';
  const permissions = {
    manageSettings: manages || level === 'specialist_pro',
    manageTeam: manages || level === 'specialist_pro',
    frontDesk: manages || level === 'reception',
  };
  const role = manages ? level : 'staff';
  await installAuditSession(page, role, permissions);
  const reply = (path: string, json: unknown) =>
    page.route(path, (route) => route.fulfill({ json }));
  await reply(org + '/permissions', {
    permissions: [{ key: 'viewClientContacts', default: false }],
    me: { role, access: level, permissions },
  });
  await reply(org + '/members', members);
  await reply(org + '/invitations', []);
  await reply(org + '/staff-categories', []);
  await reply(guard, {
    enabled: true,
    maxChanges: null,
    windowHours: 720,
    lateCancelMinutes: null,
    maxNoShows: 2,
    action: 'approval',
    version: 1,
  });
  await reply(guard + '/clients', { currency: 'PLN', items: [] });
  await Promise.all([
    page.waitForResponse('**/v1/organizations/org/locations'),
    page.goto(app.url),
  ]);
  return permissions;
}

for (const width of [320, 1280]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl' });
    const t = DICTIONARIES.pl;
    for (const level of levels)
      test(level + ' has the expected rights and guard actions', async ({ page }) => {
        const permissions = await session(page, level);
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        await more.click();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await Promise.all([
          expect(button(page, t.guard.open)).toHaveCount(permissions.manageSettings ? 1 : 0),
          expect(button(page, t.businessMenu.teamAndHours)).toHaveCount(
            permissions.manageTeam ? 1 : 0,
          ),
        ]);
        if (!permissions.manageSettings) return;
        await Promise.all([page.waitForResponse(guard), button(page, t.guard.open).click()]);
        await expect(page.getByText(t.guard.none, { exact: true })).toBeVisible();
        await button(page, t.guard.rulesChange).click();
        const field = page.getByRole('textbox', { name: t.guard.noShows, exact: true });
        await field.fill('0');
        await button(page, t.guard.rulesSave).click();
        await Promise.all([
          expect(field).toHaveAccessibleDescription('! ' + t.guard.problem.noShows),
          expect(field).toHaveAttribute('aria-invalid', 'true'),
        ]);
        await field.fill('3');
        await page.route(guard, async (route) => {
          expect(route.request().method()).toBe('PUT');
          const body = route.request().postDataJSON();
          expect(body).toMatchObject({ maxNoShows: 3, version: 1 });
          await route.fulfill({ json: { ...body, version: 2 } });
        });
        await button(page, t.guard.rulesSave).click();
        await expect(page.getByText(t.guard.rulesSaved, { exact: true })).toBeVisible();
        await button(page, t.guard.back).click();
        await button(page, t.businessMenu.teamAndHours).click();
        if (level === 'specialist_pro') {
          await expect(
            page.getByRole('heading', { name: t.team.title, exact: true }),
          ).toBeVisible();
          await expect(button(page, t.navigation.more)).toHaveCount(0);
          await expect(button(page, t.rights.open)).toHaveCount(0);
          return;
        }
        await button(page, t.navigation.more).click();
        await button(page, t.rights.open).click();
        await Promise.all([
          expect(page.getByText(t.rights.noCategories, { exact: true })).toBeVisible(),
          expect(
            page.getByText(t.navigation.settings + ' — ' + t.rights.allow, { exact: false }),
          ).toBeVisible(),
        ]);
        for (const protectedLevel of ['owner', 'manager']) {
          await expect(button(page, t.rights.change + ': ' + protectedLevel)).toHaveCount(0);
        }
        // The owner can give the reception another level; nobody else can.
        await expect(button(page, t.rights.change + ': reception')).toHaveCount(
          level === 'owner' ? 1 : 0,
        );
        if (level === 'manager') {
          await expect(page.getByText(t.rights.ownerOnly, { exact: true })).toBeVisible();
          await expect(button(page, t.rights.addCategory)).toHaveCount(0);
          await expect(button(page, t.rights.change + ': specialist_pro')).toHaveCount(0);
          return;
        }
        await button(page, t.rights.change + ': specialist_pro').click();
        await button(page, t.rights.tune).click();
        const allow = page.getByRole('radio', {
          name: t.rights.names.viewClientContacts + ': ' + t.rights.allow,
          exact: true,
        });
        const box = await allow.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
        await allow.click();
        const writes: unknown[] = [];
        await page.route(org + '/members/specialist_pro/permissions', (route) => {
          const body = route.request().postDataJSON();
          writes.push(body);
          if (writes.length === 1) return route.abort();
          return route.fulfill({
            json: { ...members.find((m) => m.access === 'specialist_pro'), ...body, version: 2 },
          });
        });
        const save = button(page, t.rights.save);
        await save.click();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
          t.offline.title,
        );
        await expect(allow).toBeChecked();
        await save.click();
        await expect(page.getByText(t.rights.saved, { exact: true })).toBeVisible();
        const expected = {
          version: 1,
          staffCategoryId: null,
          overrides: { viewClientContacts: true, manageSettings: true },
        };
        expect(writes).toEqual([expected, expected]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      });
  });
}

for (const locale of LOCALES)
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true });
    test('revoked guard access explains the restriction and lets the specialist return', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      await session(page, 'specialist_pro');
      await page.route(guard, (route) =>
        route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } }),
      );
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await Promise.all([page.waitForResponse(guard), button(page, t.guard.open).click()]);
      await expect(
        page.getByText(
          t.rights.title + ' · ' + t.guard.title + ': ' + t.rights.deny + '. ' + t.rights.ownerOnly,
          { exact: true },
        ),
      ).toBeVisible();
      await expect(button(page, t.guard.rulesChange)).toHaveCount(0);
      await button(page, t.guard.back).click();
      await expect(button(page, t.guard.open)).toBeVisible();
    });
  });
