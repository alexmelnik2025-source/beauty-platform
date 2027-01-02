import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

for (const mobile of [true, false]) {
  test(`N80: independent salon choices and failed saves in the ${mobile ? 'app' : 'web account'}`, async ({
    page,
  }) => {
    const app = mobile ? await serveApp('mobile-client') : null;
    const person = {
      id: 'n80',
      email: 'n80@example.test',
      locale: 'pl',
      receiveVisitSummary: true,
    };
    const items = [
      { customerId: 'first', salonName: 'Salon ' + 'Luna'.repeat(12), granted: true },
      { customerId: 'second', salonName: 'Studio Park', granted: false },
    ];
    const writes: unknown[] = [];
    try {
      if (app) await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n80'));
      await page.route('**/v1/**', (route) => {
        const request = route.request();
        const { pathname, searchParams } = new URL(request.url());
        if (pathname === '/v1/client/me') return route.fulfill({ json: person });
        if (pathname === '/v1/client/me/marketing' && searchParams.get('locale') === 'pl') {
          return route.fulfill({ json: { text: pl.book.marketing, items } });
        }
        if (request.method() === 'PUT') {
          const body = request.postDataJSON();
          writes.push({ pathname, body });
          if (writes.length === 1) return route.abort();
          const item = items.find(
            (row) => pathname === '/v1/client/me/marketing/' + row.customerId,
          );
          if (!item) return route.fulfill({ status: 404 });
          item.granted = body.granted;
          return route.fulfill({ json: item });
        }
        return route.fulfill({ json: { items: [], total: 0 } });
      });
      await page.goto(app?.url ?? '/pl/c');
      if (app) {
        await openClientTab(page, 'profile');
        await page.getByRole('button', { name: 'Powiadomienia', exact: true }).click();
      }
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const toggle = (name: string) =>
        page.getByRole(mobile ? 'switch' : 'checkbox', {
          name: `${name}. ${pl.book.marketing}`,
          exact: true,
        });
      const first = toggle(items[0]!.salonName);
      const second = toggle(items[1]!.salonName);
      await expect(first).toBeChecked();
      await expect(second).not.toBeChecked();
      await expectFits(page.getByText(items[0]!.salonName, { exact: true }));
      await first.click();
      await expect(page.getByText(pl.error.network)).toBeVisible();
      await expect(first).toBeChecked();
      await first.click();
      await expect(first).not.toBeChecked();
      await expect(second).not.toBeChecked();
      await second.click();
      await expect(second).toBeChecked();
      await expect(first).not.toBeChecked();
      const off = {
        pathname: '/v1/client/me/marketing/first',
        body: { granted: false, locale: 'pl' },
      };
      expect(writes).toEqual([
        off,
        off,
        { pathname: '/v1/client/me/marketing/second', body: { granted: true, locale: 'pl' } },
      ]);
    } finally {
      app?.server.close();
    }
  });
}
