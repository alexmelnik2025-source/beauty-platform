import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  salon,
  useAuditPreview,
} from './audit-business';
import { openDay } from './mobile-app';

const url = useAuditPreview();
const other = { ...salon, id: 'wola', name: 'Studio Wola', slug: 'studio-wola' };

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${locale} ${width}px ${colorScheme}`, () => {
        test.use({ locale, viewport: { width, height: 800 }, isMobile: true, colorScheme });

        test('N119: only the remaining branch opens after manager access narrows', async ({
          page,
        }) => {
          const t = DICTIONARIES[locale];
          await installAuditSession(page, 'manager');
          // Start with two choices on the same phone, then restore the session with just one.
          await page.route(
            '**/v1/organizations/org/locations',
            (route) => route.fulfill({ json: [other, salon] }),
            { times: 1 },
          );
          await openAuditSalon(page, url());
          const choice = page.getByRole('button', { name: other.name, exact: true });
          await expect(choice).toHaveAccessibleDescription(new RegExp(t.salons.role.manager));
          await expect(page.getByRole('button', { name: salon.name, exact: true })).toBeVisible();

          const requested = new Set<string>();
          page.on('request', (request) => {
            const path = new URL(request.url()).pathname;
            const id = path.match(/^\/v1\/organizations\/org\/locations\/([^/]+)/)?.[1];
            if (id) requested.add(id);
          });
          await openDay(page, () => page.reload());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await expectAuditTextFits(page.getByRole('heading', { name: salon.name, exact: true }));
          await expect(page.getByText(t.salons.role.manager, { exact: true })).toBeVisible();
          await expect(page.getByRole('button', { name: t.changeSalon, exact: true })).toHaveCount(
            0,
          );
          await expect(page.getByText(other.name, { exact: true })).toHaveCount(0);
          expect([...requested]).toEqual([salon.id]);
        });
      });
    }
  }
}
