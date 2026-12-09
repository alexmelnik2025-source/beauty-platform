import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';

const auditUrl = useAuditPreview();

for (const [lang, locale] of [
  ['pl', 'pl-PL'],
  ['en', 'en-GB'],
  ['uk', 'uk-UA'],
  ['ru', 'ru-RU'],
] as const) {
  test.describe(locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 320, height: 740 } });
    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(`${role} can recover the saved session after an offline start`, async ({ page }) => {
        const t = DICTIONARIES[lang];
        await installAuditSession(page, role);
        let attempts = 0;
        await page.route('**/v1/auth/refresh', async (route) => {
          if (++attempts === 1) await route.abort('internetdisconnected');
          else await route.fallback();
        });
        await Promise.all([
          page.waitForEvent(
            'requestfailed',
            (request) => new URL(request.url()).pathname === '/v1/auth/refresh',
          ),
          page.goto(auditUrl()),
        ]);
        const message = page.getByRole('alert');
        await expect(message).toHaveText(t.offline.title);
        await scaleAuditText(page, message);
        await expectAuditTextFits(message);
        const retry = page.getByRole('button', { name: t.offline.retry, exact: true });
        await expectAuditTextFits(retry.getByText(t.offline.retry, { exact: true }));
        await Promise.all([
          page.waitForResponse('**/v1/organizations/org/permissions'),
          retry.click(),
        ]);
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        await expect(tab(t.navigation.calendar)).toHaveAttribute('aria-selected', 'true');
        await Promise.all([
          expect(tab(t.clients.open)).toHaveCount(role === 'staff' ? 0 : 1),
          expect(tab(t.shop.open)).toHaveCount(role === 'staff' ? 0 : 1),
        ]);
        await tab(t.navigation.more).click();
        const item = (name: string) => page.getByRole('button', { name, exact: true });
        await Promise.all([
          expect(item(t.history.open)).toHaveCount(role === 'owner' ? 1 : 0),
          expect(item(t.navigation.settings)).toHaveCount(role === 'staff' ? 0 : 1),
          expect(item(t.notifications.open)).toBeVisible(),
        ]);
        expect(attempts).toBe(2);
      });
    }
  });
}
