import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function expectReadable(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 0.99 });
  const clipped = await item.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const range = document.createRange();
      // A hanging space at a line break can extend beyond centered text.
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const rect of range.getClientRects()) {
          for (let el = node.parentElement; el; el = el.parentElement) {
            const box = el.getBoundingClientRect();
            if (
              rect.left < box.left - 1 ||
              rect.right > box.right + 1 ||
              rect.top < box.top - 2 ||
              rect.bottom > box.bottom + 2
            )
              return word[0];
            if (el === root) break;
          }
        }
      }
    }
    return null;
  });
  expect(clipped).toBeNull();
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} at ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 667 }, isMobile: true });
      test('visit tabs, card and end of profile at 130% text', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const copy = visitCopy[locale];
        const visit = {
          id: 'si',
          time: '10:00',
          date: '2099-12-10',
          end: '2099-12-10T09:30:00Z',
          start: '2099-12-10T09:00:00Z',
          status: 'confirmed',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          salon: {
            name: 'Studio SI',
            slug: 'studio-si',
            addressLine: 'Prosta 1',
            city: 'Warszawa',
          },
          staff: { displayName: 'Ola' },
          service: { name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
          canChange: true,
        };
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'si'));
        await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
        const reply = (path: string, json: unknown) =>
          page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
        await reply('me', { email: 'si@example.test', locale });
        await reply('me/contact', { name: 'Ola', phone: null });
        await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
        await reply('appointments?scope=upcoming', { items: [visit] });
        await reply('appointments?scope=past', { items: [] });
        await reply('waitlist', { items: [] });
        await reply('shop/orders', { orders: [] });
        await reply('appointments/si/products', {
          currency: 'PLN',
          reservations: [],
          available: [],
          totalGrosze: 0,
        });
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        const panel = page.getByRole('tabpanel');
        await enlargeText(panel.getByRole('heading', { name: t.visits.title }), width);
        const tab = (name: string) => panel.getByRole('tab', { name, exact: true });
        for (const label of [t.visits.upcoming, copy.pastTab, copy.ordersTab]) {
          await expectReadable(tab(label));
        }
        await expect(tab(t.visits.upcoming)).toHaveAttribute('aria-selected', 'true');
        const card = panel.getByRole('button', {
          name: '10:00 Strzyżenie, Studio SI',
          exact: true,
        });
        await expect(card).toContainText(visit.time + ' · ' + visit.service.name);
        await expect(card).toContainText(visit.staff.displayName + ' · ' + visit.salon.name);
        await expect(card).not.toContainText(t.visits.status.confirmed);
        await expect(panel.getByText(t.voucherCheck.open)).toHaveCount(0);
        await expectReadable(card);
        const unnamed = panel.getByRole('button', { name: /^\s*$/ });
        await expect(unnamed).toHaveCount(0);
        for (const [label, empty] of [
          [copy.pastTab, t.visits.emptyPast],
          [copy.ordersTab, t.shipping.empty],
        ] as const) {
          await tab(label).click();
          await expect(tab(label)).toHaveAttribute('aria-selected', 'true');
          await expectReadable(panel.getByText(empty, { exact: true }));
          await expect(unnamed).toHaveCount(0);
        }
        await openClientTab(page, 'profile');
        const settings = panel.getByRole('button', { name: t.discovery.settings, exact: true });
        await settings.click();
        await expect(
          panel.getByRole('switch', { name: profileWords[locale].summary }),
        ).toBeVisible();
        await expect(unnamed).toHaveCount(0);
        for (const button of await panel.getByRole('button').all()) await expectReadable(button);
        const language = panel.getByRole('button', { name: t.language, exact: true });
        await expectReadable(language);
        const nav = page
          .getByRole('tablist')
          .filter({ has: page.getByRole('tab', { name: t.visits.profile, exact: true }) });
        const lastBox = await language.boundingBox();
        const barBox = await nav.locator('..').boundingBox();
        expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(barBox!.y + 1);
        await language.click();
        await expect(language).toHaveAttribute('aria-expanded', 'true');
      });
    });
  }
}
