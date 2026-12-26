import { expect, type Page } from '@playwright/test';

export async function checkStockRetry(page: Page, panel: 'delivery' | 'stocktake') {
  const box = page.getByTestId(panel);
  const input = box.getByRole('textbox');
  const id = (await input.getAttribute('id'))!.slice(panel.length + 1);
  const save = box.getByRole('button');
  for (const invalid of ['-1', '1.5', '100001']) {
    await input.fill(invalid);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
  }
  await input.fill('');
  await save.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('2');
  const keys: string[] = [];
  let stock = 4;
  const list = '**/locations/*/products';
  const write = list + '/' + panel;
  await page.route(list, (route) =>
    route.fulfill({ json: { products: [{ id, stockQuantity: stock }], reserved: [] } }),
  );
  await page.route(write, (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    return route.abort();
  });
  for (let i = 0; i < 2; i++) {
    await save.click();
    await expect(save).toBeEnabled();
    await expect(box.getByRole('alert')).toBeVisible();
  }
  // Another sale during counting, or the delivery went through despite the network error.
  stock = panel === 'delivery' ? 6 : 3;
  await save.click();
  await expect(save).toBeEnabled();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expect(box.getByRole('alert')).toContainText('Stan magazynowy');
  await expect(input).toHaveValue('2');
  await save.click();
  await expect(input).toBeFocused();
  expect(keys).toHaveLength(2);
  await input.fill('1');
  await save.click();
  await expect(save).toBeEnabled();
  expect(keys).toHaveLength(3);
  expect(keys[2]).not.toBe(keys[0]);
  await page.unroute(list);
  await page.unroute(write);
}

export async function checkScanRetry(page: Page) {
  const code = page.getByTestId('visit-products-code');
  const sales = '**/appointments/*/products';
  const list = '**/locations/*/products';
  const keys: string[] = [];
  await page.route(sales, (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (keys.length === 1) return route.abort();
    return route.fulfill({
      json: {
        sales: [{ id: 'one', name: 'Pomada', quantity: 1, totalGrosze: 4900 }],
        totalGrosze: 4900,
      },
    });
  });
  await page.route(list, (route) => route.abort());
  await code.fill('5901234123457');
  await code.press('Enter');
  await expect(page.getByTestId('visit-products').getByRole('alert')).toBeVisible();
  await code.press('Enter');
  await expect(code).toHaveValue('');
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await code.fill('5901234123457');
  await code.press('Enter');
  await expect(code).toHaveValue('');
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).not.toBe(keys[0]);
  await page.unroute(sales);
  await page.unroute(list);
}
