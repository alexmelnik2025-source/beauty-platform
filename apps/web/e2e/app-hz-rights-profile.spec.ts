import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

const org = '**/v1/organizations/org';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function openRights(page: Page, role: 'owner' | 'manager', selectedRole = role) {
  await installAuditSession(page, role);
  if (selectedRole !== role) {
    await page.route('**/v1/me', (route) =>
      route.fulfill({
        json: {
          user: { id: 'user' },
          organizations: [{ id: 'org', name: 'Studio', role: selectedRole }],
        },
      }),
    );
  }
  const members = (['owner', 'manager', 'staff'] as const).map((memberRole) => ({
    membershipId: memberRole,
    role: memberRole,
    status: 'active',
    locationIds: ['loc'],
    user: { id: memberRole === role ? 'user' : memberRole, name: memberRole },
    version: 1,
    staffCategoryId: null,
    overrides: {},
  }));
  await page.route(org + '/members', (route) => route.fulfill({ json: members }));
  await page.route(org + '/invitations', (route) => route.fulfill({ json: [] }));
  await page.route(org + '/staff-categories', (route) =>
    route.fulfill({
      json: [{ id: 'senior', name: 'Senior', permissions: {}, memberCount: 0, version: 1 }],
    }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, pl.businessMenu.teamAndHours);
  await button(page, pl.navigation.more).click();
  await button(page, pl.rights.open).click();
  await scaleAuditText(page, page.getByRole('heading', { name: pl.rights.title, exact: true }));
  await expect(page.getByText('staff', { exact: true })).toBeVisible();
}

test('the owner can edit a specialist but cannot remove their own rights', async ({ page }) => {
  const r = pl.rights;
  await openRights(page, 'owner');
  await expect(button(page, r.change + ': owner')).toHaveCount(0);
  await expect(button(page, r.change + ': manager')).toHaveCount(0);
  await button(page, r.change + ': staff').click();
  await button(page, r.tune).click();
  const deny = page.getByRole('radio', { name: r.names.createOwnAppointments + ': ' + r.deny });
  await deny.check();
  await expect(deny).toBeChecked();
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: pl.navigation.unsaved }));
  // "Ustaw osobno" → the person → the list → the team.
  for (let step = 0; step < 3; step++) await button(page, r.back).click();
  await button(page, pl.navigation.more).click();
  await button(page, r.open).click();
  await button(page, r.change + ': staff').click();
  await button(page, r.tune).click();
  await expect(deny).toBeChecked();
  await button(page, r.cancel).click();
  await button(page, r.change + ': staff').click();
  await button(page, r.tune).click();
  await expect(deny).not.toBeChecked();
  await expect(button(page, r.cancel)).toHaveCount(0);
  for (let step = 0; step < 2; step++) await button(page, r.back).click();
  await button(page, r.addCategory).click();
  await button(page, r.save).click();
  const name = page.getByRole('textbox', { name: r.categoryName });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('! ' + r.noName);
  await expectAuditTextFits(page.getByRole('alert'));
});

for (const selectedRole of ['manager', 'owner'] as const) {
  test(`manager has read-only rights even when the salon was selected as ${selectedRole}`, async ({
    page,
  }) => {
    await openRights(page, 'manager', selectedRole);
    await expectAuditTextFits(page.getByText(pl.rights.ownerOnly, { exact: true }));
    await expect(page.getByText('Senior', { exact: true })).toBeVisible();
    for (const label of [
      pl.rights.change + ': staff',
      pl.rights.change + ': Senior',
      pl.rights.remove + ': Senior',
      pl.rights.addCategory,
      pl.rights.save,
    ]) {
      await expect(button(page, label)).toHaveCount(0);
    }
  });
}

test('a specialist keeps language edits on exit and retries with the current profile', async ({
  page,
}) => {
  await installAuditSession(page, 'staff');
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.more }).click();
  await expect(button(page, pl.profile.open)).toBeVisible();
  await expect(button(page, pl.businessMenu.teamAndHours)).toHaveCount(0);
  await expect(button(page, pl.history.open)).toHaveCount(0);
  await button(page, pl.profile.open).click();
  await scaleAuditText(page, page.getByRole('heading', { name: pl.profile.title }));
  await button(page, pl.newVisit.change).click();
  const polish = page.getByRole('checkbox', { name: 'Polski' });
  const english = page.getByRole('checkbox', { name: 'English' });
  const ukrainian = page.getByRole('checkbox', { name: 'UA · Українська' });
  const languages = page.getByRole('group', { name: pl.profile.languages });
  const save = button(page, pl.profile.save);
  await expect(polish).toBeChecked();
  await polish.uncheck();
  await english.check();
  await button(page, pl.profile.back).click();
  await openBusinessMenu(page, pl.profile.open);
  await button(page, pl.newVisit.change).click();
  await expect(english).toBeChecked();
  await expect(polish).not.toBeChecked();
  await expect(page.getByRole('status')).toHaveText(pl.navigation.unsaved);
  const staff = {
    id: 'staff',
    userId: 'user',
    displayName: 'Anna',
    active: true,
    languages: ['pl', 'uk'],
  };
  await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: [staff] }));
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/staff/staff/languages', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? route.abort()
      : route.fulfill({ json: { ...staff, languages: body.languages } });
  });
  await save.click();
  await expect(languages).toHaveAttribute('aria-invalid', 'false');
  await expect(languages.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expectAuditTextFits(page.getByRole('alert'));
  await button(page, pl.profile.back).click();
  await openBusinessMenu(page, pl.profile.open);
  await button(page, pl.newVisit.change).click();
  await expect(ukrainian).toBeChecked();
  await expect(english).toBeChecked();
  await expect(polish).not.toBeChecked();
  await save.click();
  await expect(page.getByRole('status')).toHaveText(pl.profile.saved);
  await expect(save).toBeDisabled();
  expect(writes).toEqual([{ languages: ['en'] }, { languages: ['uk', 'en'] }]);
});

test('history announces an empty log only after the failed request is retried', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  let reads = 0;
  await page.route(org + '/audit-log?*', (route) =>
    ++reads === 1 ? route.abort() : route.fulfill({ json: { items: [], next: null } }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, pl.history.open);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(page.getByText(pl.history.empty, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(pl.history.empty);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(button(page, pl.history.more)).toHaveCount(0);
  expect(reads).toBe(2);
});

test('a long audit title and actor are fully readable at 320 px and 130% text', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const entityName = 'Koloryzacja'.repeat(12);
  const actor = 'Aleksandra ' + 'Kowalska'.repeat(10);
  await page.route(org + '/audit-log?*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'one',
            action: 'service.created',
            at: '2026-12-03T10:00:00Z',
            entityName,
            actor: { id: 'user', name: actor },
          },
        ],
        next: null,
      },
    }),
  );
  await page.goto(app.url);
  await openBusinessMenu(page, pl.history.open);
  await scaleAuditText(page, page.getByRole('heading', { name: pl.history.title }));
  const title = pl.history.actions['service.created'] + ': ' + entityName;
  const row = page.getByRole('listitem');
  await expect(row).toHaveAccessibleName(new RegExp(`^${title}\\. ${actor} · .+11:00$`));
  await expectAuditTextFits(row.getByText(title, { exact: true }));
  await expectAuditTextFits(row.getByText(actor, { exact: false }));
});
