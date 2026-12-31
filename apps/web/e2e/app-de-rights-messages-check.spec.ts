import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { openMessageRow } from './message-row';

const preview = useAuditPreview();
const org = '**/v1/organizations/org';
const conflict = { status: 409, json: { error: { code: 'VERSION_CONFLICT' } } };
const failure = { status: 500, json: { error: { code: 'INTERNAL_ERROR' } } };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}
async function twice(control: Locator) {
  await target(control);
  await control.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

for (const [locale, width] of [
  ['pl', 320],
  ['en', 390],
  ['uk', 320],
  ['ru', 390],
] as const) {
  test.describe(locale + ' ' + width, () => {
    test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
    const t = DICTIONARIES[locale];
    async function menu(page: Page) {
      await page.goto(preview());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await enlargeText(page.getByRole('heading', { name: t.navigation.more, exact: true }), width);
    }
    const role = locale === 'en' || locale === 'uk' ? 'manager' : 'owner';
    test(role + ' rights and category recovery', async ({ page }) => {
      await installAuditSession(page, role);
      const r = t.rights;
      let person = {
        membershipId: 'm',
        role: 'staff',
        access: 'specialist',
        status: 'active',
        locationIds: ['loc'],
        user: { id: 'm', name: 'Eva', email: 'eva@example.com' },
        version: 1,
        staffCategoryId: null,
        permissions: {},
        overrides: {},
      };
      const categories: object[] = [];
      let creates = 0;
      await page.route(org + '/members', (route) => route.fulfill({ json: [person] }));
      await page.route(org + '/invitations', (route) => route.fulfill({ json: [] }));
      await page.route(org + '/staff-categories', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: categories });
        creates++;
        categories.push({
          ...route.request().postDataJSON(),
          id: 'senior',
          version: 1,
          memberCount: 0,
        });
        return route.abort();
      });
      await menu(page);
      await button(page, t.businessMenu.teamAndHours).click();
      await button(page, t.navigation.more).click();
      await button(page, r.open).click();
      const change = button(page, r.change + ': Eva');
      if (role === 'manager') {
        await expect(page.getByText(r.ownerOnly, { exact: true })).toBeVisible();
        await expect(page.getByText('Eva', { exact: true })).toBeVisible();
        await expect(change).toHaveCount(0);
        await expect(button(page, r.addCategory)).toHaveCount(0);
        return;
      }
      const writes: unknown[] = [];
      await page.route(org + '/members/m/permissions', (route) => {
        const body = route.request().postDataJSON();
        writes.push(body);
        if (writes.length === 1) {
          person = { ...person, version: 2, overrides: { viewClientNotes: true } };
          return route.fulfill(conflict);
        }
        person = { ...person, ...body, version: 3 };
        return route.fulfill({ json: person });
      });
      await change.click();
      await button(page, r.tune).click();
      const allow = page.getByRole('radio', {
        name: r.names.viewClientContacts + ': ' + r.allow,
        exact: true,
      });
      await target(allow);
      await allow.click();
      const save = button(page, r.save);
      await twice(save);
      await expect(page.getByText(r.changedMeanwhile, { exact: true })).toBeVisible();
      await expect(allow).toBeChecked();
      await save.click();
      await expect(page.getByText(r.saved, { exact: true })).toBeVisible();
      expect(writes).toHaveLength(2);
      expect(writes[1]).toEqual({
        version: 2,
        staffCategoryId: null,
        overrides: { viewClientContacts: true, viewClientNotes: true },
      });
      await button(page, r.addCategory).click();
      await page.getByRole('textbox', { name: r.categoryName }).fill('Senior');
      await save.click();
      await expect(page.getByText(t.error.network)).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(1);
      await save.click();
      await expect(page.getByText(r.categorySaved, { exact: true })).toBeVisible();
      expect(creates).toBe(1);
      const updates: unknown[] = [];
      let deletes = 0;
      await page.route(org + '/staff-categories/senior', (route) => {
        if (route.request().method() === 'PATCH') {
          updates.push(route.request().postDataJSON());
          if (updates.length === 1) {
            categories[0] = { ...categories[0], ...route.request().postDataJSON(), version: 2 };
            return route.abort();
          }
          return route.fulfill(conflict);
        }
        categories.pop();
        if (++deletes === 1) return route.abort();
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
      });
      await button(page, r.change + ': Senior').click();
      const contacts = page.getByRole('checkbox', {
        name: r.names.viewClientContacts,
        exact: true,
      });
      await contacts.check();
      await expect(contacts).toBeChecked();
      await save.click();
      await expect(page.getByText(t.error.network)).toBeVisible();
      await expect(contacts).not.toBeChecked();
      await save.click();
      await expect(page.getByText(r.categorySaved, { exact: true })).toBeVisible();
      expect(updates).toHaveLength(2);
      expect(updates[1]).toEqual(updates[0]);
      expect(updates[1]).toMatchObject({ permissions: { viewClientContacts: true } });
      await button(page, r.remove + ': Senior').click();
      await button(page, r.yes).click();
      await expect(page.getByText(t.error.network)).toBeVisible();
      await button(page, r.yes).click();
      await expect(page.getByText(r.removed, { exact: true })).toBeVisible();
    });
    test('messages distinguish a lost response from another edit', async ({ page }) => {
      await installAuditSession(page, role);
      const m = t.messages;
      let saved = {
        version: 1,
        reminderDaysBefore: 3,
        reminderHoursBefore: 24,
        waitlistHoldMinutes: 0,
        rebookReminderDays: 0,
      };
      const writes: unknown[] = [];
      await page.route('**' + auditBase, (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: saved });
        const body = route.request().postDataJSON();
        writes.push(body);
        if (writes.length === 1) {
          saved = { ...saved, ...body, version: 2 };
          return route.abort();
        }
        if (writes.length === 2) return route.fulfill(conflict);
        if (writes.length === 3) {
          saved = { ...saved, version: 3, reminderDaysBefore: 8 };
          return route.fulfill(conflict);
        }
        return route.fulfill({ json: { ...saved, ...body, version: 4 } });
      });
      await menu(page);
      await button(page, m.open).click();
      await openMessageRow(page, m.daysReminder);
      const field = page.getByRole('textbox', { name: m.reminderDaysBefore });
      await page.getByRole('button', { name: m.other, exact: true }).click();
      await field.fill('5');
      const save = button(page, m.save);
      await twice(save);
      await expect(page.getByText(t.error.network)).toBeVisible();
      await save.click();
      await expect(page.getByText(m.saved, { exact: true })).toBeVisible();
      await openMessageRow(page, m.daysReminder);
      await field.fill('7');
      await save.click();
      await expect(page.getByText(m.changedMeanwhile, { exact: true })).toBeVisible();
      await expect(field).toHaveValue('7');
      await save.click();
      await expect(page.getByText(m.saved, { exact: true })).toBeVisible();
      expect(writes).toHaveLength(4);
      expect(writes[3]).toEqual({ version: 3, reminderDaysBefore: 7 });
      await page.route('**' + auditBase + '/notification-preview', (route) => route.abort());
      await openMessageRow(page, m.daysReminder);
      await expect(page.getByText(t.error.network)).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(1);
    });
    test('alert settings survive failed conflict refresh and double tap', async ({ page }) => {
      await installAuditSession(page, role);
      const w = alertSettingsWords[locale];
      const settings = {
        version: 1,
        morningSummary: true,
        lowStock: true,
        tillDifferenceGrosze: 500,
        awaitingApprovalHours: 1,
      };
      let reads = 0;
      const writes: unknown[] = [];
      await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [] }));
      await page.route('**' + auditBase + '/staff-alert-settings', (route) => {
        if (route.request().method() === 'GET') {
          reads++;
          return route.fulfill(
            reads === 2
              ? failure
              : { json: { ...settings, version: reads, lowStock: reads === 1 } },
          );
        }
        const body = route.request().postDataJSON();
        writes.push(body);
        return route.fulfill(
          writes.length === 1 ? conflict : { json: { ...settings, ...body, version: 4 } },
        );
      });
      await menu(page);
      await button(page, t.notifications.open).click();
      await button(page, w.title).click();
      const morning = page.getByRole('switch', { name: w.morningSummary, exact: true });
      await target(morning);
      await morning.click();
      await twice(button(page, w.save));
      await expect(button(page, t.day.refresh)).toBeVisible();
      await expect(morning).not.toBeChecked();
      expect(writes).toHaveLength(1);
      await button(page, t.day.refresh).click();
      await expect(page.getByText(w.conflict)).toBeVisible();
      await expect(morning).not.toBeChecked();
      await expect(page.getByRole('switch', { name: w.lowStock })).not.toBeChecked();
      await button(page, w.save).click();
      await expect(page.getByText(w.saved, { exact: true })).toBeVisible();
      expect(writes).toEqual([
        { version: 1, morningSummary: false },
        { version: 3, morningSummary: false },
      ]);
    });
    test('staff retries read receipt and refreshes shop rights', async ({ page }) => {
      await installAuditSession(page, 'staff');
      let read = false;
      let marks = 0;
      await page.route('**/v1/me/notifications?*', (route) =>
        route.fulfill({
          json: [
            {
              id: 'item',
              organizationId: 'org',
              read,
              type: 'shop.low_stock',
              data: { locationId: 'loc', productName: 'Wax' },
            },
          ],
        }),
      );
      await page.route('**/v1/me/notifications/read', (route) => {
        if (++marks === 1) return route.abort();
        read = true;
        return route.fulfill({ json: { updated: 1 } });
      });
      await menu(page);
      let checks = 0;
      await page.route(org + '/permissions', (route) =>
        route.fulfill(
          ++checks === 1
            ? failure
            : { json: { me: { role: 'staff', permissions: { manageShop: checks === 3 } } } },
        ),
      );
      await button(page, t.notifications.open).click();
      const row = page.getByRole('listitem').filter({ hasText: 'Wax' });
      await row.getByRole('button').click();
      await expect(row.getByText(t.error.network)).toBeVisible();
      const retry = row.getByRole('button', { name: new RegExp('^' + t.retry) });
      await target(retry);
      await retry.click();
      await expect(row.getByRole('button')).toHaveCount(0);
      const refresh = button(page, t.day.refresh);
      await refresh.click();
      await expect.poll(() => checks).toBe(2);
      await expect(row.getByRole('button')).toHaveCount(0);
      await refresh.click();
      await target(row.getByRole('button', { name: /Wax/ }));
      expect(marks).toBe(2);
    });
  });
}
