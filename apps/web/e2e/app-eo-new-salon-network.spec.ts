import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const locations = '**/v1/organizations/org/locations';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const width of [320, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ isMobile: true, viewport: { width, height: 800 } });

    test('checks both writes after lost replies and keeps rejected fields editable', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const org = { id: 'org', name: 'Studio EO', role: 'owner' };
      let companies = 0;
      const salons: unknown[] = [];
      let rejectAddress = true;
      await page.route('**/v1/me', (r) =>
        r.fulfill({ json: { user: { id: 'owner' }, organizations: companies ? [org] : [] } }),
      );
      await page.route('**/v1/organizations', (r) => {
        companies++;
        return r.fulfill({ status: 201, body: '{"id":' });
      });
      await page.route(locations, (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: salons });
        if (rejectAddress) {
          rejectAddress = false;
          return r.fulfill({
            status: 422,
            json: {
              error: {
                code: 'INVALID_ADDRESS',
                details: [{ path: 'addressLine', message: 'invalid' }],
              },
            },
          });
        }
        salons.push({ ...r.request().postDataJSON(), id: 'loc' });
        return r.abort('connectionreset');
      });
      await page.goto(preview());
      await button(page, pl.salons.create).click();
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const address = field(pl.salon.address);
      await field(pl.newSalon.orgName).fill(org.name);
      await address.fill('Rynek');
      await field(pl.salon.city).fill('Warszawa');
      await field(pl.salon.postalCode).fill('00-001');
      const create = button(page, pl.newSalon.create);
      await create.click();
      await expect(page.getByRole('alert')).toHaveText(pl.error.generic);
      await create.click();
      await expect(address).toHaveAccessibleDescription('! ' + pl.salon.badAddress);
      await expect(address).toHaveValue('Rynek');
      await expect(field(pl.salon.city)).toHaveValue('Warszawa');
      await address.fill('Rynek 1');
      await create.click();
      await expect(page.getByTestId('offline-banner')).toContainText(pl.offline.title);
      await expect(create).toBeEnabled();
      await create.click();
      await expect(page.getByRole('tab', { name: pl.navigation.calendar })).toBeVisible();
      expect(companies).toBe(1);
      expect(salons).toHaveLength(1);
    });

    test('retries the salon list and then the setup card', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(locations, (r) => r.abort(), { times: 1 });
      await page.route('**' + auditBase + '/services', (r) => r.fulfill({ json: [] }));
      await page.route(
        '**' + auditBase + '/services',
        (r) => r.fulfill({ status: 503, json: {} }),
        { times: 1 },
      );
      await page.goto(preview());
      await expect(page.getByTestId('offline-banner')).toContainText(pl.offline.title);
      await button(page, pl.offline.retry).click();
      const card = page.getByRole('group', { name: pl.setup.title });
      await expect(card.getByRole('alert')).toHaveText(pl.error.generic);
      await button(page, pl.day.refresh + ': ' + pl.setup.title).click();
      await expect(button(page, pl.navigation.more + ': ' + pl.setup.title)).toBeVisible();
      await expect(card.getByRole('alert')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
