import { expect, test, type ElementHandle, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

const org = '**/v1/organizations/org';
const pl = DICTIONARIES.pl;
const client = { id: 'lq', name: 'Łucja Żak', phone: '+48600100200', email: 'lucja@example.org' };
const visit = {
  id: 'past',
  locationId: 'loc',
  start: '2021-06-01T10:00:00Z',
  status: 'completed',
  serviceName: 'Strzyżenie LQ',
  staffName: 'Anna',
};
const detail = {
  ...client,
  version: 1,
  locale: 'pl',
  tags: [],
  note: null,
  marketingConsent: null,
  visits: [visit],
  summary: {},
  products: { purchases: [], totals: [] },
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route(org + path, (route) => route.fulfill({ json }));
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await reply(page, '/customers?*', []);
  await reply(page, '/customers/lq', detail);
  await reply(page, '/loyalty/accounts/lq', {
    customer: { id: 'lq' },
    mode: 'points',
    balance: 13,
    lifetimeEarned: 20,
    coupons: [],
    transactions: [],
  });
  await reply(page, '/loyalty/program', { enabled: true });
  await reply(page, '/loyalty/rewards', []);
});

for (const width of [320, 1280]) {
  test.describe('PL ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    async function openClients(page: Page) {
      await page.goto(app.url);
      await page.getByRole('tab', { name: pl.clients.open, exact: true }).click();
      const heading = page.getByRole('heading', { name: pl.clients.title, exact: true });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const initial = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(initial * 1.3, 1);
    }

    test('search, paginate and open the visit history and bonus balance', async ({ page }) => {
      const c = pl.clients;
      const entries = Array.from({ length: 101 }, (_, i) => ({
        ...client,
        id: String(i),
        name: 'Klient ' + i,
      }));
      const offsets: number[] = [];
      const searches: string[] = [];
      await page.route(org + '/customers?*', (route) => {
        const params = new URL(route.request().url()).searchParams;
        const query = params.get('search');
        const offset = Number(params.get('offset'));
        if (query) searches.push(query);
        else offsets.push(offset);
        return route.fulfill({
          json: query === client.name ? [client] : query ? [] : entries.slice(offset, offset + 50),
        });
      });
      await openClients(page);
      const search = page.getByLabel(c.search, { exact: true });
      // FlatList moves the footer as it measures rows. Reach the final row of each
      // loaded page before clicking the footer, just as when scrolling by hand.
      async function scrollToClient(index: number) {
        const row = button(page, c.card + ': Klient ' + index);
        let scroller!: ElementHandle<HTMLElement>;
        await expect(async () => {
          const handle = await search.evaluateHandle((field) => {
            for (let view = field.parentElement; view; view = view.parentElement) {
              if (
                view.scrollHeight > view.clientHeight &&
                /auto|scroll/.test(getComputedStyle(view).overflowY)
              ) {
                view.scrollTop = view.scrollHeight;
                return view;
              }
            }
            return null;
          });
          const view = handle.asElement();
          expect(view, 'Client list is scrollable').not.toBeNull();
          await expect(row).toBeInViewport({ timeout: 200 });
          expect(await row.evaluate((el, list) => list.contains(el), view!)).toBe(true);
          scroller = view!;
        }).toPass({ timeout: 15000 });
        return scroller;
      }
      for (const count of [50, 100]) {
        await expect(page.getByText(fill(c.first, { count: String(count) }))).toBeVisible();
        await scrollToClient(count - 1);
        await button(page, c.more).click();
      }
      // FlatList can recycle the last row. Measure the same container we scrolled.
      const list = await scrollToClient(100);
      const timings = await list.evaluate(async (scroller) => {
        const end = scroller.scrollTop;
        const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
        const start = await frame();
        let previous = start;
        let slowest = 0;
        for (let step = 1; step <= 20; step++) {
          scroller.scrollTop = end * (1 - step / 20);
          const now = await frame();
          slowest = Math.max(slowest, now - previous);
          previous = now;
        }
        return { distance: end, milliseconds: previous - start, slowestFrameMs: slowest };
      });
      expect(timings.distance).toBeGreaterThan(0);
      await test.info().attach('client-list-scroll', {
        contentType: 'application/json',
        body: JSON.stringify(timings),
      });
      await expect(button(page, c.more)).toHaveCount(0);
      expect(offsets).toEqual([0, 50, 100]);
      await search.fill('Brak wyniku');
      await expect(page.getByText(c.none, { exact: true })).toBeVisible();
      await search.fill(client.name);
      await button(page, c.card + ': ' + client.name).click();
      await expect(page.getByText(visit.serviceName + ' · Anna')).toBeVisible();
      expect(searches).toEqual(['Brak wyniku', client.name]);
      await button(page, pl.navigation.more).click();
      await expect(page.getByRole('heading', { name: c.bonuses })).toBeVisible();
      await expect(page.getByText(/^13,00\s*zł$/)).toBeVisible();
      await reply(page, '/audit-log?*', { items: [], next: null });
      await openBusinessMenu(page, pl.history.open);
      await expect(page.getByRole('status')).toHaveText(pl.history.empty);
    });

    test('validate contacts, preserve them offline and submit once per attempt', async ({
      page,
    }) => {
      await openClients(page);
      const k = pl.clientCard;
      await button(page, k.add).click();
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const create = button(page, k.create);
      const box = await create.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await field(k.name).fill(client.name);
      await field(k.phone).fill('12');
      await create.click();
      await expect(field(k.phone)).toHaveAccessibleDescription('! ' + k.badPhone);
      await field(k.phone).fill(client.phone);
      await field(k.email).fill('abc');
      await create.click();
      await expect(field(k.email)).toHaveAccessibleDescription('! ' + k.badEmail);
      await field(k.email).fill(client.email);
      const writes: unknown[] = [];
      await page.route(org + '/customers', (route) => {
        writes.push(route.request().postDataJSON());
        return writes.length === 1
          ? route.abort('internetdisconnected')
          : route.fulfill({ json: detail });
      });
      const submit = () =>
        create.evaluate((el: HTMLElement) => {
          el.click();
          el.click();
        });
      await submit();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      for (const [label, value] of [
        [k.name, client.name],
        [k.phone, client.phone],
        [k.email, client.email],
      ] as const) {
        await expect(field(label)).toHaveValue(value);
      }
      await submit();
      await expect(page.getByRole('heading', { name: client.name })).toBeVisible();
      const body = { name: client.name, phone: client.phone, email: client.email, locale: 'pl' };
      expect(writes).toEqual([body, body]);
    });
  });
}

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated list, contact fields and visit history', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await reply(page, '/customers?*', [client]);
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.clients.open, exact: true }).click();
      await button(page, t.clientCard.add).click();
      await expect(
        page.getByRole('textbox', { name: t.clientCard.phone, exact: true }),
      ).toBeVisible();
      await button(page, t.clientCard.cancel).click();
      await button(page, t.clients.card + ': ' + client.name).click();
      await expect(page.getByText(t.clients.history, { exact: true })).toBeVisible();
      await expect(page.locator('body')).not.toContainText(
        /\b(?:clientCard|clients|history)\.[a-zA-Z]+/,
      );
    });
  });
}
