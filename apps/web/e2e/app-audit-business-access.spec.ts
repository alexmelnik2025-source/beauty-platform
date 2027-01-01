import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, firstLocale, LANGUAGE_NAMES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';
import { openDay } from './mobile-app';

const auditUrl = useAuditPreview();

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const title = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const tokens = { accessToken: 'audit-access', refreshToken: 'audit-refresh' };
const org = '**/v1/organizations/org';

function gate() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });

    test('code sign-in and an empty salon list survive a dropped connection', async ({ page }) => {
      const firstSend = gate();
      let sends = 0;
      let verifies = 0;
      await page.route('**/v1/auth/code', async (route) => {
        expect(route.request().postDataJSON()).toEqual({ email: 'salon@example.org', locale });
        if (++sends === 1) {
          await firstSend.pending;
          return route.abort();
        }
        return route.fulfill({ json: { channel: 'email' } });
      });
      await page.route('**/v1/auth/code/verify', (route) => {
        if (++verifies === 1) {
          return route.fulfill({ status: 403, json: { error: { code: 'NO_INVITATION' } } });
        }
        return route.fulfill({ json: tokens });
      });
      await page.route('**/v1/me', (route) => route.fulfill({ json: { organizations: [] } }));
      await page.goto(auditUrl());
      // The app opens in the language of a German or Lithuanian phone, in Polish on the older ones.
      const first = firstLocale(locale);
      await scaleAuditText(page, title(page, DICTIONARIES[first].signIn.title));
      await button(page, DICTIONARIES[first].language + ': ' + LANGUAGE_NAMES[first]).click();
      const ukrainian = button(page, 'UA · ' + LANGUAGE_NAMES.uk);
      await expectAuditTextFits(ukrainian);
      await button(
        page,
        (locale === 'uk' ? 'UA' : locale.toUpperCase()) + ' · ' + LANGUAGE_NAMES[locale],
      ).click();
      await expect(title(page, t.signIn.title)).toBeVisible();
      const contact = page.getByRole('textbox', { name: t.signIn.contact, exact: true });
      const send = button(page, t.signIn.sendCode);
      await expect(send).toBeDisabled();
      await contact.fill('salon@example.org');
      try {
        await send.dblclick();
        await expect(send).toBeDisabled();
        await expect.poll(() => sends).toBe(1);
      } finally {
        firstSend.release();
      }
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
        t.offline.title,
      );
      await expect(contact).toHaveValue('salon@example.org');
      await send.click();
      const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
      const confirm = button(page, t.signIn.confirm);
      await expect(confirm).toBeDisabled();
      await code.fill('001234');
      await confirm.click();
      await expectAuditTextFits(page.getByRole('alert'));
      await expect(code).toHaveAccessibleDescription('! ' + t.signIn.noInvitation);
      await expect(code).not.toHaveAttribute('aria-invalid', 'true');
      // A renewed invitation and a new code allow the person to continue.
      await send.click();
      await expect(code).toHaveValue('');
      await code.fill('005678');
      await confirm.dblclick();
      await expect(title(page, t.salons.title)).toBeVisible();
      await expectAuditTextFits(page.getByText(t.salons.none, { exact: true }));
      await expect(button(page, t.salons.create)).toBeEnabled();
      expect(verifies).toBe(2);
      await page.route('**/v1/auth/logout', (route) => route.abort());
      await button(page, t.signOut).dblclick();
      await expect(contact).toHaveValue('');
      expect(
        await page.evaluate(() => localStorage.getItem('beauty.business.refreshToken')),
      ).toBeNull();
    });

    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(role + ' has the right profile, permission and sharing actions', async ({ page }) => {
        await installAuditSession(page, role);
        const studio = {
          id: 'loc',
          name: 'Studio DR',
          city: 'Warszawa',
          currency: 'PLN',
          slug: 'studio-dr',
          timezone: 'Europe/Warsaw',
          defaultLocale: 'pl',
          onlineBookingEnabled: false,
        };
        const me = {
          id: 'staff',
          userId: 'user',
          displayName: 'Ola',
          active: true,
          languages: [],
        };
        await page.route(org + '/locations', (route) =>
          route.fulfill({
            json: [studio, { ...studio, id: 'loc2', name: 'Filia' }],
          }),
        );
        await page.route('**' + auditBase, (route) => route.fulfill({ json: studio }));
        await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: [me] }));
        await openAuditSalon(page, auditUrl());
        await scaleAuditText(page, title(page, t.salons.title));
        const choice = button(page, studio.name);
        await expect(choice).toHaveAccessibleDescription(new RegExp(t.salons.role[role]));
        await expectAuditTextFits(choice);
        await openDay(page, () => choice.dblclick());
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        await more.click();
        await page.route('**' + auditBase + '/staff', (route) => route.abort(), { times: 1 });
        await button(page, t.profile.open).click();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await page.getByRole('button', { name: t.offline.retry, exact: true }).dblclick();
        await expectAuditTextFits(page.getByText(me.displayName, { exact: true }));
        await expect(page.getByText(t.profile.none, { exact: true })).toHaveCount(0);
        await button(page, t.newVisit.change).click();
        await page.getByRole('checkbox', { name: 'UA · Українська' }).click();
        const save = button(page, t.profile.save);
        const write = gate();
        let writes = 0;
        await page.route('**' + auditBase + '/staff/staff/languages', async (route) => {
          expect(route.request().postDataJSON()).toEqual({ languages: ['uk'] });
          if (++writes === 1) {
            await write.pending;
            return route.abort();
          }
          return route.fulfill({ json: { ...me, languages: ['uk'] } });
        });
        try {
          await save.dblclick();
          await expect(save).toBeDisabled();
          await expect.poll(() => writes).toBe(1);
        } finally {
          write.release();
        }
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await expect(page.getByRole('checkbox', { name: 'UA · Українська' })).toBeChecked();
        await save.click();
        await expect(page.getByRole('status')).toHaveText(t.profile.saved);
        expect(writes).toBe(2);
        await button(page, t.profile.back).click();

        if (role === 'staff') {
          await Promise.all([
            expect(button(page, t.businessMenu.teamAndHours)).toHaveCount(0),
            expect(button(page, t.bookingLink.open)).toHaveCount(0),
          ]);
          return;
        }

        await page.route(org + '/members', (route) => route.fulfill({ json: [] }));
        await page.route(org + '/invitations', (route) => route.fulfill({ json: [] }));
        await page.route(org + '/staff-categories', (route) => route.fulfill({ json: [] }));
        await page.route(org + '/staff-categories', (route) => route.abort(), { times: 1 });
        await button(page, t.businessMenu.teamAndHours).click();
        // After PR #127 (DI) "Uprawnienia" sits under the team screen's "Więcej ▸".
        const teamMore = button(page, t.navigation.more);
        if ((await teamMore.getAttribute('aria-expanded')) !== 'true') await teamMore.click();
        await button(page, t.rights.open).click();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await page.getByRole('button', { name: t.offline.retry, exact: true }).dblclick();
        await expectAuditTextFits(page.getByText(t.rights.noPeople, { exact: true }));
        await expect(page.getByText(t.rights.noCategories, { exact: true })).toBeVisible();
        if (role === 'owner') {
          await button(page, t.rights.addCategory).click();
          const category = page.getByRole('textbox', { name: t.rights.categoryName });
          await expect(button(page, t.rights.save)).toHaveCount(0);
          await category.fill(' ');
          // One tap: the focus moves to the name, so a second one would land on a permission.
          await button(page, t.rights.save).click();
          await expect(page.getByRole('alert')).toContainText(t.rights.noName);
          await category.fill('');
          await button(page, t.rights.cancel).click();
        } else {
          await expect(button(page, t.rights.addCategory)).toHaveCount(0);
          await expectAuditTextFits(page.getByText(t.rights.ownerOnly, { exact: true }));
        }
        await button(page, t.rights.back).click();
        await button(page, t.team.back).click();

        await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: [] }));
        await page.route('**' + auditBase, (route) => route.abort(), { times: 1 });
        await button(page, t.bookingLink.open).click();
        await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
          t.offline.title,
        );
        await page.getByRole('button', { name: t.offline.retry, exact: true }).dblclick();
        await expectAuditTextFits(page.getByText(t.bookingLink.offline, { exact: true }));
        await button(page, t.navigation.more).click();
        await expect(page.getByRole('img', { name: t.bookingLink.qrAlt })).toBeVisible();
        await expect(title(page, t.bookingLink.staffQrTitle)).toHaveCount(0);
        const dialog = gate();
        const urls: string[] = [];
        await page.exposeFunction('openAuditShareSheet', async (data: { url: string }) => {
          urls.push(data.url);
          await dialog.pending;
        });
        await page.evaluate(() =>
          Object.defineProperty(navigator, 'share', {
            value: Reflect.get(window, 'openAuditShareSheet'),
          }),
        );
        const share = button(page, t.bookingLink.share + ': ' + studio.name);
        try {
          await share.dblclick();
          await expect(share).toBeDisabled();
          await expect(button(page, t.businessMenu.share + ': ' + studio.name)).toBeDisabled();
          await expect.poll(() => urls.length).toBe(1);
        } finally {
          dialog.release();
        }
        await expect(share).toBeEnabled();
        expect(urls).toHaveLength(1);
        expect(new URL(urls[0]!).pathname).toBe('/pl/b/studio-dr');
      });
    }
  });
}
