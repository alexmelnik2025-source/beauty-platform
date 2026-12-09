import { seedBusinessLocale } from './business-locale';
import { expect, test } from '@playwright/test';
import { en } from '../../mobile-business/src/locales/en';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const org = '**/v1/organizations/org';
const location = org + '/locations/salon';
const salon = {
  id: 'salon',
  name: 'Salon GP',
  city: 'Warszawa',
  slug: 'salon-gp',
  defaultLocale: 'pl',
  currency: 'PLN',
  onlineBookingEnabled: true,
};

for (const [locale, t] of [
  ['pl-PL', pl],
  ['en-GB', en],
] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });
    test.beforeEach(async ({ page }) => {
      await seedBusinessLocale(page);
      await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'team'));
      await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
      for (const [path, json] of [
        ['**/v1/auth/refresh', { accessToken: 'team', refreshToken: 'team' }],
        [
          '**/v1/me',
          {
            user: { id: 'owner' },
            organizations: [{ id: 'org', role: 'owner', name: salon.name }],
          },
        ],
        [org + '/locations', [salon]],
        [location, salon],
        [location + '/staff', []],
        [org + '/members', []],
        [org + '/invitations', []],
      ] as const)
        await page.route(path, (route) => route.fulfill({ json }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    });

    test('an invitation keeps its draft and retries the rejected field once', async ({ page }) => {
      let posts = 0;
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(org + '/invitations', async (route) => {
        if (route.request().method() !== 'POST') return route.fulfill({ json: [] });
        if (++posts === 1) {
          await waiting;
          return route.fulfill({
            status: 400,
            json: {
              error: { code: 'VALIDATION_ERROR', details: [{ path: 'phone', message: 'invalid' }] },
            },
          });
        }
        return route.fulfill({ status: 201, json: {} });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button(t.businessMenu.teamAndHours).click();
      await expect(page.getByText(t.team.none)).toBeVisible();
      await button(t.team.newPerson).click();
      const email = page.getByRole('textbox', { name: t.team.email });
      const phone = page.getByRole('textbox', { name: t.team.phone });
      await email.fill('gp@example.com');
      await phone.fill('+48600100200');
      await button(t.team.send).evaluate((node) => {
        (node as HTMLElement).click();
        (node as HTMLElement).click();
      });
      await expect.poll(() => posts).toBe(1);
      release();
      await expect(phone).toHaveAccessibleDescription('! ' + t.team.problem.phone);
      await expect(phone).toHaveAttribute('aria-invalid', 'true');
      await expect(email).toHaveValue('gp@example.com');
      await phone.fill('+48600100201');
      await expect(page.getByRole('alert')).toHaveCount(0);
      const bounds = await button(t.team.send).boundingBox();
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
      await button(t.team.send).click();
      await expect(page.getByRole('status')).toContainText('gp@example.com');
      expect(posts).toBe(2);
    });

    test('the specialist profile keeps other edits after the server rejects one field', async ({
      page,
    }) => {
      const staff = {
        id: 'anna',
        displayName: 'Anna',
        active: true,
        specialties: [],
        serviceIds: [],
        sortOrder: 0,
        version: 1,
        bio: null,
        customSpecialty: null,
      };
      await page.route(location + '/staff', (route) => route.fulfill({ json: [staff] }));
      await page.route(location + '/services', (route) => route.fulfill({ json: [] }));
      let saves = 0;
      await page.route(location + '/staff/anna', (route) => {
        if (++saves === 1)
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'customSpecialty', message: 'invalid' }],
              },
            },
          });
        expect(route.request().postDataJSON()).toMatchObject({
          displayName: 'Anna K.',
          customSpecialty: 'Spa',
        });
        return route.fulfill({
          json: { ...staff, displayName: 'Anna K.', customSpecialty: 'Spa', version: 2 },
        });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button(t.businessMenu.teamAndHours).click();
      await button(t.schedule.teamOpen).click();
      await button('Anna').click();
      await button(t.staffProfile.edit).click();
      const name = page.getByRole('textbox', { name: t.staffProfile.name, exact: true });
      const custom = page.getByRole('textbox', { name: t.staffProfile.custom, exact: true });
      await name.fill('Anna K.');
      await custom.fill('Test');
      await button(t.staffProfile.save).click();
      await expect(custom).toHaveAccessibleDescription('! ' + t.error.generic);
      await expect(name).toHaveValue('Anna K.');
      await custom.fill('Spa');
      await button(t.staffProfile.save).click();
      await expect(page.getByText(t.staffProfile.saved, { exact: true })).toBeVisible();
      expect(saves).toBe(2);
    });

    test('a rejected removal refreshes a promoted owner and leaves access intact', async ({
      page,
    }) => {
      let promoted = false;
      const user = { id: 'm', name: 'Anna', email: 'anna@example.com' };
      await page.route(org + '/members', (route) =>
        route.fulfill({
          json: [
            {
              membershipId: 'm',
              user,
              locationIds: ['salon'],
              role: promoted ? 'owner' : 'manager',
            },
          ],
        }),
      );
      await page.route(org + '/members/m', (route) => {
        expect(route.request().method()).toBe('DELETE');
        promoted = true;
        return route.fulfill({ status: 400, json: { error: { code: 'CANNOT_REMOVE_OWNER' } } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button(t.businessMenu.teamAndHours).click();
      const remove = button(t.team.remove + ': Anna');
      await remove.click();
      await button(t.team.yes).click();
      await expect(page.getByRole('alert')).toHaveText(t.rights.changedMeanwhile);
      await expect(page.getByText(t.team.roles.owner + ' · ' + user.email)).toBeVisible();
      await expect(remove).toHaveCount(0);
    });

    test('the share button recovers when the system denies clipboard access', async ({ page }) => {
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'share', { value: undefined });
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          get() {
            throw new DOMException('Denied', 'SecurityError');
          },
        });
      });
      await page.getByRole('button', { name: t.bookingLink.open, exact: true }).click();
      await page.getByRole('button', { name: t.navigation.more, exact: true }).click();
      const share = page.getByRole('button', { name: t.bookingLink.share + ': ' + salon.name });
      await share.click();
      await expect(page.getByRole('status')).toHaveText(t.bookingLink.failed);
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } }),
      );
      await share.click();
      await expect(page.getByRole('status')).toHaveText(t.bookingLink.copied);
    });
  });
}
