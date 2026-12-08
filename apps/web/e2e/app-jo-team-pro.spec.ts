import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { uk } from '../../mobile-business/src/locales/uk';
import { installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const [locale, t] of [
  ['pl-PL', pl],
  ['uk-UA', uk],
] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });

    for (const role of ['staff', 'owner', 'manager'] as const) {
      test(`${role} sees the team data allowed for their role`, async ({ page }) => {
        await installAuditSession(page, role, { manageTeam: true });
        const restrictedReads: string[] = [];
        const member = {
          membershipId: 'owner-membership',
          role: 'owner',
          locationIds: ['loc'],
          user: { id: 'owner', name: 'Maria', email: 'owner@example.test' },
        };
        const invitation = {
          id: 'invitation',
          status: 'pending',
          role: 'staff',
          locationIds: ['loc'],
          email: 'invite@example.test',
          staffMemberId: null,
        };
        for (const [endpoint, json] of [
          ['members', [member]],
          ['invitations', [invitation]],
        ] as const) {
          await page.route('**/v1/organizations/org/' + endpoint, (route) => {
            restrictedReads.push(endpoint);
            return route.fulfill(role === 'staff' ? { status: 403, json: {} } : { json });
          });
        }
        await page.goto(app.url);
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await page.getByRole('button', { name: t.businessMenu.teamAndHours, exact: true }).click();
        await expect(page.getByText('Anna', { exact: true })).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
        const invite = page.getByRole('button', { name: t.team.newPerson, exact: true });
        if (role === 'staff') {
          expect(restrictedReads).toEqual([]);
          await expect(invite).toHaveCount(0);
          await expect(page.getByText(t.team.hasAccount, { exact: true })).toHaveCount(0);
        } else {
          await expect(invite).toBeVisible();
          await expect(page.getByText(member.user.email, { exact: false })).toBeVisible();
          await expect(page.getByText(invitation.email, { exact: true })).toBeVisible();
        }
      });
    }
  });
}
