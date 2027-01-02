import { expect, test } from '@playwright/test';
import { createShop, openCabinet } from './cabinet-shop';

/** N67 in the cabinet. The answers about Base are written here: no Base is ever asked. */
const shots = process.env.STOCK_SHOTS;

for (const width of [1280, 390])
  test(`the cabinet says who counts the goods at ${width}px`, async ({ browser, request }) => {
    const email = `base-${width}-${Date.now().toString(36)}@example.com`;
    const { base: salon } = await createShop(request, email);
    const page = await openCabinet(browser, email, width);
    const base = `**${salon}/shop/integrations/base`;
    await page.route(base, (route) =>
      route.fulfill({
        json: {
          connected: true,
          tokenHint: '0000',
          tokenReadable: true,
          inventoryId: '307',
          inventoryName: 'Sklep',
          priceGroupId: '105',
          warehouseId: 'bl_201',
          lastImportAt: null,
          syncEveryMinutes: 60,
          lastSyncAt: '2027-01-02T12:41:00.000Z',
          lastErrorCode: null,
          importedProducts: 112,
          orders: {
            enabled: false,
            newStatusId: null,
            handedStatusId: null,
            cancelledStatusId: null,
            failing: 0,
          },
        },
      }),
    );
    await page.route(base + '/runs', (route) => route.fulfill({ json: { runs: [] } }));
    const stock = {
      master: 'vibni',
      sending: false,
      waiting: 1,
      queue: [
        {
          id: 'm1',
          productId: 'wax',
          name: 'Wosk',
          kind: 'write_off',
          change: -1,
          at: '2027-01-02T12:41:00.000Z',
          status: 'waiting',
          attempts: 2,
          baseBefore: 10,
          target: 9,
        },
      ],
      differences: [
        {
          productId: 'oil',
          name: 'Olejek do brody',
          vibni: 8,
          base: 9,
          checkedAt: '2027-01-02T12:41:00.000Z',
        },
      ],
    };
    await page.route(base + '/stock', (route) => route.fulfill({ json: stock }));
    await page.route(base + '/stock/master', (route) => {
      if (stock.differences.length)
        return route.fulfill({
          status: 409,
          json: { error: { code: 'BASE_STOCK_DIFFERENCES', message: 'x' } },
        });
      stock.master = route.request().postDataJSON().master;
      return route.fulfill({ json: stock });
    });
    await page.route(base + '/stock/oil/resolve', (route) => {
      expect(route.request().postDataJSON()).toEqual({ use: 'base', vibni: 8, base: 9 });
      stock.differences = [];
      return route.fulfill({ json: stock });
    });
    await page.goto('/pl/app/shop/integrations');
    const panel = page.getByTestId('base-stock');
    await expect(panel).toContainText('produkty: 112 · do sprawdzenia: 1');
    await expect(panel).toContainText(/Odpis · Wosk −1.*13:41 · próba 2 · w Base 10 → 9/);
    await panel.getByRole('radio', { name: /^Base/ }).click();
    await expect(panel.getByRole('alert')).toContainText('Najpierw wybierz właściwą liczbę');
    await expect(panel.getByRole('radio', { name: /^VIBNI/ })).toBeChecked();
    await panel.getByRole('button', { name: 'Wybierz — Olejek do brody' }).click();
    await panel.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
    if (shots) await panel.screenshot({ path: `${shots}/n67-cabinet-${width}.png` });
    await panel.getByRole('button', { name: 'Weź 9 z Base' }).click();
    await expect(panel).toContainText('Wszystkie liczby się zgadzają.');
    await panel.getByRole('radio', { name: /^Base/ }).click();
    await expect(panel.getByRole('radio', { name: /^Base/ })).toBeChecked();
    await page.context().close();
  });
