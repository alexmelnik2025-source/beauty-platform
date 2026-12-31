import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession, scaleAuditText, expectAuditTextFits } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const org = '**/v1/organizations/org';
const name = 'Łukasz Żółć';
const customer = {
  id: 'gn',
  name,
  phone: '+48600100200',
  email: null,
  locale: 'pl',
  version: 1,
  tags: [],
  note: null,
  marketingConsent: null,
  summary: {},
  visits: [],
  products: { purchases: [], totals: [] },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    const t = DICTIONARIES[locale];
    test.use({ viewport: { width: 320, height: 740 }, locale, isMobile: true });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(org + '/customers?*', (r) => r.fulfill({ json: [customer] }));
      await page.route(org + '/customers/gn', (r) => r.fulfill({ json: customer }));
      await Promise.all([
        page.waitForResponse('**/v1/organizations/org/locations'),
        page.goto(app.url),
      ]);
      await Promise.all([
        page.waitForResponse(org + '/customers?*'),
        page.getByRole('tab', { name: t.clients.open, exact: true }).click(),
      ]);
      await expect(button(page, t.clients.card + ': ' + name)).toBeVisible();
      await scaleAuditText(page, page.getByText(name, { exact: true }));
    });

    test('a late empty result cannot replace the phone search', async ({ page }) => {
      const field = page.getByRole('textbox', { name: t.clients.search });
      let stale: Route | undefined;
      await page.route(org + '/customers?*', async (route) => {
        const query = new URL(route.request().url()).searchParams.get('search');
        if (query === name) stale = route;
        else await route.fulfill({ json: query === customer.phone ? [customer] : [] });
      });
      await Promise.all([
        page.waitForRequest(
          (request) => new URL(request.url()).searchParams.get('search') === name,
        ),
        field.fill(name),
      ]);
      await expect.poll(() => Boolean(stale)).toBe(true);
      // The new query cancels the old one, and its late answer must change nothing.
      await Promise.all([
        page.waitForEvent('requestfailed', (request) => request === stale!.request()),
        page.waitForResponse((r) => new URL(r.url()).searchParams.get('search') === customer.phone),
        field.fill('+48 600 100 200'),
      ]);
      const row = button(page, t.clients.card + ': ' + name);
      await expect(row).toBeVisible();
      await stale!.fulfill({ json: [] }).catch(() => {});
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await expect(row).toBeVisible();
      await field.fill('xyz');
      await expect(page.getByText(t.clients.none, { exact: true })).toBeVisible();
      await field.scrollIntoViewIfNeeded();
      await expect(field).toBeInViewport({ ratio: 1 });
    });

    test('overlapping pages advance by the number of rows received', async ({ page }) => {
      const offsets: number[] = [];
      await page.route(org + '/customers?*', async (route) => {
        const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
        offsets.push(offset);
        const size = offset === 100 ? 1 : 50;
        const rows = Array.from({ length: size }, (_, i) => {
          const id = String(Math.max(0, offset - 1) + i);
          return { ...customer, id, name: 'GN ' + id };
        });
        await route.fulfill({ json: rows });
      });
      const pageResponse = (offset: number) =>
        page.waitForResponse((response) => {
          const requestUrl = new URL(response.url());
          return (
            requestUrl.pathname === '/v1/organizations/org/customers' &&
            Number(requestUrl.searchParams.get('offset')) === offset
          );
        });
      await Promise.all([pageResponse(0), page.getByLabel(t.clients.search).press('Enter')]);
      const more = button(page, t.clients.more);
      await expect(
        page.getByText(t.clients.first.replace('{count}', '50'), { exact: true }),
      ).toBeVisible();
      await expect(more).toBeEnabled();
      // FlatList mounts the footer before the last rows. Follow it as each batch renders.
      const scrollToLast = async (id: number) => {
        await expect
          .poll(async () => {
            await more.scrollIntoViewIfNeeded();
            return button(page, t.clients.card + ': GN ' + id).isVisible();
          })
          .toBe(true);
        await more.scrollIntoViewIfNeeded();
        await expect(more).toBeInViewport();
      };
      await scrollToLast(49);
      await Promise.all([pageResponse(50), more.press('Enter')]);
      await expect(
        page.getByText(t.clients.first.replace('{count}', '99'), { exact: true }),
      ).toBeVisible();
      await expect(more).toBeEnabled();
      await scrollToLast(98);
      await Promise.all([pageResponse(100), more.press('Enter')]);
      await expect(more).toHaveCount(0);
      await expect(button(page, t.clients.card + ': GN 99')).toBeVisible();
      expect(offsets).toEqual([0, 50, 100]);
    });

    for (const edit of [false, true]) {
      test(
        (edit ? 'edit' : 'create') +
          ' validates fields and retries the same request after disconnect',
        async ({ page }) => {
          const k = t.clientCard;
          if (edit) await button(page, t.clients.card + ': ' + name).click();
          await button(page, edit ? k.edit : k.add).click();
          const field = (label: string) => page.getByRole('textbox', { name: label, exact: true });
          const save = button(page, edit ? k.saveEdit : k.create);
          await field(k.name).fill('');
          await save.click();
          await expect(field(k.name)).toHaveAccessibleDescription('! ' + k.badName);
          await field(k.name).fill('Anna Żak');
          await field(k.phone).fill('12');
          await save.click();
          await expect(field(k.phone)).toHaveAccessibleDescription('! ' + k.badPhone);
          await field(k.phone).fill('+48 600 100 201');
          await field(k.email).fill('anna@');
          await save.click();
          await expect(field(k.email)).toHaveAccessibleDescription('! ' + k.badEmail);
          await field(k.email).fill('anna@example.org');
          const bodies: unknown[] = [];
          await page.route(org + (edit ? '/customers/gn' : '/customers'), async (r) => {
            bodies.push(r.request().postDataJSON());
            if (bodies.length === 1) return r.abort('internetdisconnected');
            await r.fulfill({ json: { ...customer, name: 'Anna Żak' } });
          });
          await save.evaluate((el) => {
            (el as HTMLElement).click();
            (el as HTMLElement).click();
          });
          await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
            t.offline.title,
          );
          expect(bodies).toHaveLength(1);
          await expect(field(k.email)).toHaveValue('anna@example.org');
          await save.scrollIntoViewIfNeeded();
          await expectAuditTextFits(save);
          await save.click();
          await expect(page.getByText(edit ? k.saved : k.created, { exact: true })).toBeVisible();
          expect(bodies).toHaveLength(2);
          expect(bodies[1]).toEqual(bodies[0]);
        },
      );
    }
  });
}
