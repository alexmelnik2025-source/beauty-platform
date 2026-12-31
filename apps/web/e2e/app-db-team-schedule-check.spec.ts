import { expect, test, type Locator, type Page } from '@playwright/test';
import type { TimeOffList } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const org = '**/v1/organizations/org';
const roster = '**' + auditBase + '/staff';
const hours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };
const anna = {
  id: 'a',
  displayName: 'Anna',
  active: true,
  sortOrder: 0,
  specialties: [],
  bio: null,
  customSpecialty: null,
  serviceIds: ['cut'],
  version: 1,
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

async function target(control: Locator, name: string) {
  await expect(control).toHaveAccessibleName(name);
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    const role = width === 320 ? 'owner' : 'manager';
    const t = DICTIONARIES[locale],
      z = t.team,
      p = t.staffProfile,
      s = t.schedule;
    test.describe(`${locale} ${role} ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 800 }, isMobile: true });
      test.beforeEach(async ({ page }) => {
        await installAuditSession(page, role);
        await page.route(org + '/members', (r) => r.fulfill({ json: [] }));
        await page.route(org + '/invitations', (r) => r.fulfill({ json: [] }));
        await page.route(roster, (r) => r.fulfill({ json: [anna] }));
        await page.route(roster + '/*/working-hours', (r) => r.fulfill({ json: hours }));
        await page.route(roster + '/*/time-off', (r) => r.fulfill({ json: [] }));
        await page.goto(url());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        const label = button(page, t.businessMenu.teamAndHours).getByText(
          t.businessMenu.teamAndHours,
          { exact: true },
        );
        const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const initial = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(initial * 1.3, 1);
      });

      test('partial roster and lost invitation, cancellation and access removal', async ({
        page,
      }) => {
        let reads = 0,
          posts = 0,
          memberReads = 0,
          cancels = 0,
          removals = 0;
        const email = 'db@example.test';
        const member = {
          membershipId: 'm',
          role: 'manager',
          locationIds: ['loc'],
          user: { id: 'u', name: 'Eva', email: 'eva@example.test' },
        };
        await page.route(org + '/members', (route) => {
          memberReads++;
          return route.fulfill({ json: removals ? [] : [member] });
        });
        await page.route(org + '/invitations', (route) => {
          if (route.request().method() === 'POST') {
            posts++;
            return route.abort('connectionreset');
          }
          if (++reads === 1) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({
            json:
              posts && !cancels
                ? [{ id: 'i', role: 'staff', email, locationIds: ['loc'], status: 'pending' }]
                : [],
          });
        });
        await page.route(org + '/invitations/i', (route) => {
          cancels++;
          return route.abort('connectionreset');
        });
        await page.route(org + '/members/m', (route) => {
          removals++;
          return route.abort('connectionreset');
        });
        await button(page, t.businessMenu.teamAndHours).click();
        await expect(page.getByText('Anna', { exact: true })).toBeVisible();
        await expect(page.getByText('Eva', { exact: true })).toBeVisible();
        await expect(button(page, z.newPerson)).toBeDisabled();
        await target(button(page, t.day.refresh), t.day.refresh);
        await button(page, t.day.refresh).click();
        await button(page, z.newPerson).click();
        await expect.poll(() => memberReads).toBe(1);
        await target(field(page, z.email), z.email);
        await field(page, z.email).fill(email);
        await target(button(page, z.send), z.send);
        await button(page, z.send).click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await expect(field(page, z.email)).toHaveValue(email);
        await button(page, z.send).click();
        await expect(page.getByText(fill(z.sent, { email }), { exact: true })).toBeVisible();
        expect(posts).toBe(1);
        expect(reads).toBe(3);
        await button(page, z.cancelInvitation + ': ' + email).click();
        await expect(page.getByText(z.cancelled, { exact: true })).toBeVisible();
        expect(cancels).toBe(1);
        const remove = button(page, z.remove + ': Eva');
        if (role === 'owner') {
          await remove.click();
          await button(page, z.yes).click();
          await expect(page.getByText(z.removed, { exact: true })).toBeVisible();
          await expect(page.getByText('Eva', { exact: true })).toHaveCount(0);
          expect(removals).toBe(1);
        } else await expect(remove).toHaveCount(0);
      });

      test('lost creation finds only the new namesake, even after a failed verification', async ({
        page,
      }) => {
        let posts = 0,
          checks = 0;
        await page.route(roster, (route) => {
          if (route.request().method() === 'POST') {
            posts++;
            return route.abort('connectionreset');
          }
          if (posts && ++checks === 1) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({
            json: posts ? [anna, { ...anna, id: 'b', sortOrder: 10 }] : [anna],
          });
        });
        await button(page, t.businessMenu.teamAndHours).click();
        await button(page, s.teamOpen).click();
        await target(button(page, p.add), p.add);
        await button(page, p.add).click();
        await target(field(page, p.newName), p.newName);
        await field(page, p.newName).fill('Anna');
        await button(page, p.create).click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await button(page, p.create).click();
        await expect(page.getByText(t.error.generic, { exact: true })).toBeVisible();
        await expect(field(page, p.newName)).toHaveValue('Anna');
        const fresh = page.waitForRequest((r) => r.url().endsWith('/staff/b/working-hours'));
        await button(page, p.create).click();
        await expect(page.getByText(p.created, { exact: true })).toBeVisible();
        await fresh;
        expect(posts).toBe(1);
      });

      test('profile and hours survive independent outages, conflict and lost changes', async ({
        page,
      }) => {
        let services = 0,
          offReads = 0,
          hourReads = 0,
          patches = 0,
          photoDeletes = 0,
          offDeletes = 0,
          serviceWrites = 0;
        let staff = { ...anna, photoUrl: '/photo' as string | null };
        await button(page, t.businessMenu.teamAndHours).click();
        await button(page, s.teamOpen).click();
        await expect(button(page, 'Anna')).toBeVisible();
        await page.route(roster, (route) => route.fulfill({ json: [staff] }));
        await page.route('**' + auditBase + '/services', (route) =>
          ++services === 1
            ? route.fulfill({ status: 503, json: {} })
            : route.fulfill({ json: [{ id: 'cut', name: 'Cut', active: true }] }),
        );
        await page.route(roster + '/a/services', (route) => {
          serviceWrites++;
          expect(route.request().postDataJSON()).toEqual({ serviceIds: [] });
          staff = { ...staff, serviceIds: [], version: 4 };
          return route.abort('connectionreset');
        });
        await page.route(roster + '/a/working-hours', (route) => {
          hourReads++;
          return route.fulfill({ json: hours });
        });
        await page.route(roster + '/a/time-off', (route) =>
          ++offReads === 1
            ? route.abort('connectionreset')
            : route.fulfill({
                json: offDeletes
                  ? []
                  : [
                      {
                        id: 'off',
                        start: '2027-01-01T00:00',
                        end: '2027-01-02T00:00',
                        startsAt: '2026-12-31T23:00:00.000Z',
                        endsAt: '2027-01-01T23:00:00.000Z',
                        note: 'Holiday',
                      } satisfies TimeOffList[number],
                    ],
              }),
        );
        await page.route(roster + '/a/time-off/off', (route) => {
          offDeletes++;
          return route.abort('connectionreset');
        });
        await page.route(roster + '/a/photo', (route) => {
          photoDeletes++;
          staff = { ...staff, photoUrl: null };
          return route.abort('connectionreset');
        });
        await page.route(roster + '/a', (route) => {
          const body = route.request().postDataJSON();
          expect(body).toEqual({ displayName: 'Anna K', version: ++patches });
          if (patches === 1) {
            staff = { ...staff, displayName: 'Ania', version: 2 };
            return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          }
          staff = { ...staff, displayName: body.displayName, version: 3 };
          return route.abort('connectionreset');
        });
        await button(page, 'Anna').click();
        await target(button(page, s.saveWeek), s.saveWeek);
        await target(button(page, p.edit), p.edit);
        await expect(button(page, s.absence)).toHaveCount(0);
        await button(page, t.offline.retry).click();
        await expect(page.getByText('Holiday', { exact: true })).toBeVisible();
        expect(hourReads).toBe(1);
        await button(page, p.edit).click();
        await expect(page.getByText(p.servicesHint)).toHaveCount(0);
        await field(page, p.name).fill('Anna K');
        await button(page, p.save).click();
        await expect(page.getByText(p.changedMeanwhile)).toBeVisible();
        await expect(field(page, p.name)).toHaveValue('Anna K');
        await button(page, p.save).click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await expect(field(page, p.name)).toHaveValue('Anna K');
        await button(page, p.save).click();
        await expect(page.getByText(p.saved, { exact: true })).toBeVisible();
        expect(patches).toBe(2);
        expect(serviceWrites).toBe(0);
        await button(page, t.retry + ': ' + p.title).click();
        await button(page, p.edit).click();
        await expect(page.getByRole('checkbox', { name: 'Cut' })).toBeChecked();
        await page.getByRole('checkbox', { name: 'Cut' }).click();
        await button(page, p.save).click();
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await button(page, p.save).click();
        await expect(page.getByText(p.saved, { exact: true })).toBeVisible();
        await expect(page.getByText(p.noServices, { exact: true })).toBeVisible();
        expect(serviceWrites).toBe(1);
        await button(page, p.photoRemove).click();
        await button(page, p.photoYes).click();
        await expect(page.getByText(p.photoRemoved, { exact: true })).toBeVisible();
        expect(photoDeletes).toBe(1);
        await page.getByRole('button', { name: new RegExp('^' + s.remove + ':') }).click();
        await button(page, s.yes).click();
        await expect(page.getByText('Holiday', { exact: true })).toHaveCount(0);
        await expect(page.getByText(t.blocks.removed, { exact: true })).toBeVisible();
        expect(offDeletes).toBe(1);
        expect(services).toBe(2);
        expect(hourReads).toBe(1);
      });
    });
  }
}

test('a summary without profile lists leaves the schedule visible until profile retry', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'owner');
  await page.route(org + '/members', (route) => route.fulfill({ json: [] }));
  await page.route(org + '/invitations', (route) => route.fulfill({ json: [] }));
  await page.route(roster, (route) => route.fulfill({ json: [anna] }));
  await page.route(roster + '/a/working-hours', (route) => route.fulfill({ json: hours }));
  await page.route(roster + '/a/time-off', (route) => route.fulfill({ json: [] }));
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.businessMenu.teamAndHours).click();
  await button(page, t.schedule.teamOpen).click();
  await expect(button(page, 'Anna')).toBeVisible();
  await page.route(
    roster,
    (route) => route.fulfill({ json: [{ id: 'a', displayName: 'Anna', active: true }] }),
    { times: 1 },
  );
  await button(page, 'Anna').click();
  const retry = button(page, t.retry + ': ' + t.staffProfile.title);
  await expect(retry).toBeVisible();
  await expect(button(page, t.schedule.saveWeek)).toBeVisible();
  await expect(button(page, t.staffProfile.edit)).toHaveCount(0);
  await retry.click();
  await expect(button(page, t.staffProfile.edit)).toBeVisible();
});
