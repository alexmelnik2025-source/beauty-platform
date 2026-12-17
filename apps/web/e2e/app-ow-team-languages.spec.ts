import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { openBusinessMenu, serveApp } from './mobile-app';

const url = useAuditPreview();

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    for (const role of ['owner', 'manager', 'staff'] as const) {
      test(role + ' sees the permitted language controls', async ({ page }) => {
        await installAuditSession(page, role, { manageTeam: true });
        const staff = { id: 'ola', displayName: 'Ola', active: true, languages: ['pl'] };
        const path = '**' + auditBase + '/staff';
        for (const resource of ['members', 'invitations'])
          await page.route('**/v1/organizations/org/' + resource, (route) =>
            route.fulfill({ json: [] }),
          );
        await page.route(path, (route) => route.fulfill({ json: [staff] }));
        let attempts = 0;
        await page.route(path + '/ola/languages', (route) => {
          expect(role).not.toBe('staff');
          expect(route.request().method()).toBe('PUT');
          expect(route.request().postDataJSON()).toEqual({ languages: ['pl', 'en'] });
          attempts++;
          if (attempts === 1) return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } });
          staff.languages = route.request().postDataJSON().languages;
          return route.fulfill({ json: staff });
        });
        await page.goto(url());
        await openBusinessMenu(page, 'Zespół i grafik');
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        const summary = page.getByText('PL', { exact: true });
        await expectAuditTextFits(summary);
        await expect(summary).toHaveAttribute('aria-label', 'Mówi: polski');
        const toggle = page.getByRole('button', { name: /^Ola · Języki/ });
        if (role === 'staff') {
          await expect(toggle).toHaveCount(0);
          await expect(page.getByRole('checkbox')).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Zapisz języki' })).toHaveCount(0);
          return;
        }
        await toggle.click();
        await expect(page.getByRole('checkbox', { name: 'Polski' })).toBeChecked();
        const english = page.getByRole('checkbox', { name: 'English' });
        await english.click();
        const group = page.getByRole('group', { name: 'Języki', exact: true });
        const save = group.getByRole('button', { name: 'Zapisz języki' });
        await save.click();
        await expect(group.getByRole('alert')).toBeVisible();
        await expect(english).toBeChecked();
        await save.click();
        await expectAuditTextFits(page.getByText('PL EN', { exact: true }));
        expect(attempts).toBe(2);
        await page.reload();
        await openBusinessMenu(page, 'Zespół i grafik');
        await expect(toggle).toHaveAccessibleName('Ola · Języki · Mówi: polski, angielski');
        await toggle.click();
        await expect(english).toBeChecked();
      });
    }
  });
}

test('salon specialist languages fit at 320px', async ({ page }) => {
  const client = await serveApp('mobile-client');
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    const { service, staff, path } = await mockBookingSteps(page);
    await page.route('**/v1/public/locations/studio-nz', (r) =>
      r.fulfill({
        json: {
          name: 'Studio OW',
          slug: 'studio-nz',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          city: 'Warszawa',
          categories: [],
          services: [service],
          photos: [],
          openingHours: [],
          languages: [],
          staff: [
            {
              ...staff,
              languages: ['pl', 'en'],
            },
            { ...staff, id: 'Jan', displayName: 'Jan' },
          ],
        },
      }),
    );
    await page.goto(client.url + '/pl/b/studio-nz');
    await page.getByRole('tab', { name: 'Zespół' }).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    const ola = page.getByRole('button', { name: /^Ola, Mówi: polski, angielski/ });
    await expectAuditTextFits(ola.getByText('PL EN', { exact: true }));
    await page.goto(client.url + path);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await expectAuditTextFits(ola.getByText('PL EN', { exact: true }));
  } finally {
    client.server.close();
  }
});
