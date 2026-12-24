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
      test(role + ' has the correct access to both rates', async ({ page }) => {
        await installAuditSession(page, role, { manageTeam: true });
        const path = '**' + auditBase + '/reports/commissions';
        let reads = 0;
        const writes: unknown[] = [];
        const person = {
          staffId: 'staff',
          displayName: 'Anna',
          active: true,
          commissionPercent: 50,
          productCommissionPercent: 10,
        };
        for (const resource of ['members', 'invitations'])
          await page.route('**/v1/organizations/org/' + resource, (r) => r.fulfill({ json: [] }));
        await page.route(path, (r) => {
          reads++;
          return r.fulfill({ json: { staff: [person] } });
        });
        await page.route(path + '/staff', (r) => {
          expect(r.request().method()).toBe('PUT');
          const body = r.request().postDataJSON();
          writes.push(body);
          if (writes.length === 2) {
            person.productCommissionPercent = 15;
            return r.abort('connectionreset');
          }
          Object.assign(person, body);
          return r.fulfill({ json: { staff: [person] } });
        });
        await page.goto(url());
        await openBusinessMenu(page, 'Zespół i grafik');
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await expect(page.getByText('Anna', { exact: true })).toBeVisible();
        const summary = page.getByText('usługi 50% · kosmetyki 10%');
        if (role === 'staff') {
          await expect(summary).toHaveCount(0);
          expect(reads).toBe(0);
          return;
        }
        await expectAuditTextFits(summary);
        await page.getByRole('button', { name: 'Anna', exact: true }).click();
        await expect(page.getByText('50%', { exact: true })).toBeVisible();
        await expect(page.getByText('10%', { exact: true })).toBeVisible();
        const buttons = page.getByRole('button', { name: /^Z (usług|kosmetyków)/ });
        if (role === 'manager') {
          await expect(buttons).toHaveCount(0);
          await expect(page.getByRole('textbox')).toHaveCount(0);
          expect(writes).toEqual([]);
          return;
        }
        await expect(buttons).toHaveCount(2);
        await buttons.last().click();
        const services = page.getByRole('textbox', { name: 'Z usług %' });
        const products = page.getByRole('textbox', { name: 'Z kosmetyków %' });
        await expect(products).toBeFocused();
        await page.setViewportSize({ width, height: 420 });
        await expect(products).toBeInViewport({ ratio: 1 });
        await expect(services).toBeInViewport({ ratio: 1 });
        await expect(page.getByText('85 PLN', { exact: true })).toBeVisible();
        const save = page.getByRole('button', { name: 'Zapisz', exact: true });
        await services.fill('101');
        await save.click();
        await expect(services).toHaveAttribute('aria-invalid', 'true');
        expect(writes).toEqual([]);
        await services.fill('45,5');
        await products.fill('12');
        await expect(page.getByText('77,35 PLN', { exact: true })).toBeVisible();
        await save.click();
        await expect(page.getByText('45,5%', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: '‹ Zespół' }).click();
        await expectAuditTextFits(page.getByText('usługi 45,5% · kosmetyki 12%'));
        expect(writes).toEqual([{ commissionPercent: 45.5, productCommissionPercent: 12 }]);
        await page.getByRole('button', { name: 'Anna', exact: true }).click();
        await buttons.last().click();
        await products.fill('14');
        const before = reads;
        await save.click();
        await expect(page.getByText('15%', { exact: true })).toBeVisible();
        expect(reads).toBe(before + 1);
        expect(writes.slice(1)).toEqual([{ productCommissionPercent: 14 }]);
      });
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
        if (role !== 'staff') await page.getByRole('button', { name: 'Ola', exact: true }).click();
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
        await page.getByRole('button', { name: 'Ola', exact: true }).click();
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
