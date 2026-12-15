import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const clients = [
  { id: 'anna', name: 'Anna Żak' },
  { id: 'jan', name: 'Jan Nowak' },
];
const customers = '**/v1/organizations/org/customers';

async function checkControl(control: Locator) {
  await expect(control).toHaveAccessibleName(/\S/);
  await expectAuditTextFits(control);
  const size = await control.evaluate((el: HTMLElement) =>
    Math.min(el.offsetWidth, el.offsetHeight),
  );
  expect(size, control.toString()).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 640 }, isMobile: true, hasTouch: true });
      for (const role of ['owner', 'staff'] as const) {
        test(`${role} browses, filters and opens a client at 130%`, async ({ page }) => {
          const t = DICTIONARIES[locale];
          const c = t.clients;
          await installAuditSession(page, role, { frontDesk: true });
          await page.route(customers + '?*', (route) => {
            const params = new URL(route.request().url()).searchParams;
            const rows = params.has('search')
              ? []
              : params.get('inactiveDays') === '60'
                ? clients.slice(1)
                : clients;
            return route.fulfill({ json: rows });
          });
          await page.route(customers + '/tags', (route) => route.fulfill({ json: { tags: [] } }));
          await page.route(customers + '/segments', (route) =>
            route.fulfill({
              json: { birthdays: 0, consented: 0, noShows: 0, once: 0, newcomers: 0, overdue: 0 },
            }),
          );
          for (const client of clients) {
            await page.route(customers + '/' + client.id, (route) =>
              route.fulfill({
                json: {
                  ...client,
                  version: 1,
                  locale,
                  tags: [],
                  note: null,
                  marketingConsent: null,
                  visits: [],
                  summary: { lastVisitAt: null },
                  products: { purchases: [], totals: [] },
                },
              }),
            );
          }
          await page.goto(preview());
          const tab = page.getByRole('tab', { name: c.open, exact: true });
          await tab.click();
          const capsule = page.getByRole('tablist').filter({ has: tab }).locator('..');
          async function aboveCapsule(item: Locator) {
            await expect(item).toBeInViewport({ ratio: 1 });
            const box = (await item.boundingBox())!;
            expect(box.y + box.height).toBeLessThanOrEqual((await capsule.boundingBox())!.y);
          }
          const title = page.getByRole('heading', { name: c.title, exact: true });
          const font = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const original = await font();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await font()).toBeCloseTo(original * 1.3, 1);
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const row = (name: string) => button(c.card + ': ' + name);
          const filters = (n: number) => button(c.filters + ' (' + n + ')');
          const results = (n: number) => button(c.showResults + ' (' + n + ')');
          const sheet = page.getByRole('heading', { name: c.filters, exact: true });
          const first = row(clients[0]!.name);
          await aboveCapsule(first);
          await checkControl(first);
          const lastRow = row(clients[1]!.name);
          await lastRow.scrollIntoViewIfNeeded();
          await aboveCapsule(lastRow);
          await expect(page.locator('body')).not.toContainText('undefined');
          await checkControl(button(t.clientCard.add));
          await checkControl(filters(0));
          await filters(0).click();
          await expect(sheet).toBeVisible();
          const close = button(t.clientCard.cancel);
          await checkControl(close);
          await close.click();
          await expect(sheet).toHaveCount(0);
          await filters(0).click();
          const inactive = page.getByRole('radio', {
            name: fill(c.inactiveDays, { days: '60' }),
            exact: true,
          });
          await checkControl(inactive);
          await inactive.click();
          await checkControl(results(1));
          await results(1).click();
          await expect(sheet).toHaveCount(0);
          await expect(first).toHaveCount(0);
          await expect(row(clients[1]!.name)).toBeVisible();
          await filters(1).click();
          await expect(page.locator('body')).not.toContainText('undefined');
          await checkControl(button(c.clearFilters));
          await button(c.clearFilters).click();
          await expect(inactive).not.toBeChecked();
          await results(2).click();
          await expect(filters(0)).toBeVisible();
          await expect(first).toBeVisible();
          const search = page.getByRole('textbox', { name: c.search, exact: true });
          await search.fill('zzzz');
          await expect(page.getByText(c.none, { exact: true })).toBeVisible();
          await expect(first).toHaveCount(0);
          await expect(page.getByRole('alert')).toHaveCount(0);
          await search.fill('');
          await first.click();
          await expectAuditTextFits(
            page.getByRole('heading', { name: clients[0]!.name, exact: true }),
          );
          const last = page.getByText(c.noVisits, { exact: true });
          await last.scrollIntoViewIfNeeded();
          await aboveCapsule(last);
          await expectAuditTextFits(last);
          await expect(page.locator('body')).not.toContainText('undefined');
        });
      }
    });
  }
}
