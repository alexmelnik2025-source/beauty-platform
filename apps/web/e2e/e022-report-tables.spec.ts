import { test, expect, type Page } from '@playwright/test';

test.use({ hasTouch: true, viewport: { width: 320, height: 780 } });
const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };

async function cabinet(page: Page, count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    name: 'Strzyżenie i modelowanie bardzo długich włosów z pielęgnacją i masażem głowy',
    displayName: 'Aleksandra Katarzyna Konstantynowicz-Wojciechowska Nowakowska',
    completed: 1,
    noShow: 0,
    cancelledByClient: 0,
    cancelledBySalon: 0,
    revenueGrosze: i % 2 ? 0 : 123456789,
  }));
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    const data: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: { user: { id: 'me', name: 'Test' }, organizations: [{ id: 'org', name: 'Salon' }] },
      locations: [location],
      permissions: {
        me: { role: 'owner', access: 'owner', permissions: {} },
      },

      reports: {
        location,
        payouts: [],
        staff: rows,
        services: rows,
        categories: [],
        topClients: rows.map((r) => ({ ...r, name: r.displayName })),
        scope: 'location',
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        totals: {
          visits: count,
          revenueGrosze: 123456789,
          completed: count,
          paid: count,
          averageTicketGrosze: 0,
          upcoming: 0,
          noShow: 0,
          cancelledByClient: 0,
          cancelledBySalon: 0,
          clients: 0,
          newClients: 0,
          online: 0,
        },
        amounts: {
          turnoverGrosze: 123456789,
          commissionsGrosze: 0,
          tipsDueGrosze: 0,
          payoutGrosze: 0,
        },
        ownerEarningsGrosze: 0,
        products: { quantity: 0, totalGrosze: 0 },
        series: [],
        weekdays: [],
        payments: [],
        busyHours: [
          { weekday: 1, hour: 0, visits: 2 },
          { weekday: 7, hour: 23, visits: 12 },
        ],
        tillCloses: {
          differenceGrosze: 123456789,
          days: rows.map((r, i) => ({
            date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
            expectedCashGrosze: 0,
            cashInGrosze: 123456789,
            cashOutGrosze: 0,
            countedCashGrosze: 123456789,
            differenceGrosze: 0,
            nonCashGrosze: r.revenueGrosze,
          })),
        },
        idleProducts: { items: [] },
        unbookedServices: [],
        tips: { totalGrosze: 0 },
        writeOffs: {},
        deliveries: {},
        stocktakes: {},
        giftVouchers: {},
        channels: {},
        discounts: {},
        leadTime: {},
        cancelNotice: {},
        marketing: {},
        newcomers: {},
        rebooking: {},
        returnInterval: {},
      },
    };
    return route.fulfill({ json: data[url.pathname.split('/').pop()!] ?? [] });
  });
}
for (const locale of ['pl', 'uk', 'ru', 'en'])
  for (const count of [1, 200]) {
    test(locale + ' reports ' + count, async ({ page }) => {
      await cabinet(page, count);
      await page.goto('/' + locale + '/app/reports');
      const tables = page.locator('.report-table-wrap');
      await expect(tables).toHaveCount(5);
      await page.evaluate(() => document.fonts.ready);
      for (const size of [100, 200]) {
        await page.addStyleTag({ content: 'html {font-size:' + size + '% !important}' });
        for (const width of [320, 360, 390]) {
          await page.setViewportSize({ width, height: 780 });
          const issues = await tables.evaluateAll((wraps, count) => {
            const errors: string[] = [];
            if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
            for (const w of wraps) {
              const id = w.closest('section')?.dataset.testid;
              const box = w.getBoundingClientRect();
              const heat = !!w.querySelector('.report-heat');
              const rows = w.querySelectorAll('tbody tr');
              if (rows.length !== (heat ? 7 : count)) errors.push(id + ' rows');
              if (box.left < 0 || box.right > innerWidth) errors.push(id + ' outside page');
              w.scrollLeft = w.scrollWidth;
              for (const row of new Set([rows[0]!, rows[rows.length - 1]!])) {
                const cell = row.lastElementChild!;
                if (!cell.textContent) continue;
                const range = document.createRange();
                range.selectNodeContents(cell);
                const value = range.getBoundingClientRect();
                if (value.left < box.left || value.right > box.right)
                  errors.push(id + ' last column clipped');
                if (value.bottom - row.getBoundingClientRect().top > innerHeight)
                  errors.push(id + ' amount off screen when swiping from start of name');
                if (row.firstElementChild!.getBoundingClientRect().right > value.left)
                  errors.push(id + ' overlap');
              }
              w.scrollLeft = 0;
            }
            const total = document
              .querySelector('[data-testid=report-till-total]')!
              .getBoundingClientRect();
            if (!total.height || total.left < 0 || total.right > innerWidth)
              errors.push('total clipped');
            return errors;
          }, count);
          expect(issues, locale + ' ' + width + ' ' + size + '%').toEqual([]);
        }
      }
    });
  }

test('touch swipes scroll each wide report inside the page', async ({ page }) => {
  await cabinet(page, 1);
  await page.goto('/pl/app/reports');
  const tables = page.locator('.report-table-wrap');
  await expect(tables).toHaveCount(5);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const session = await page.context().newCDPSession(page);
  for (const table of await tables.all()) {
    const y = await table.evaluate((el) => {
      el.scrollIntoView({ block: 'center' });
      const box = el.getBoundingClientRect();
      return Math.round((box.top + box.bottom) / 2);
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 260, y }],
    });
    for (const x of [210, 160, 110, 60])
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y }],
      });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
  }
});
