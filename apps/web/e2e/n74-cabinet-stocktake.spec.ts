import { expect, test } from '@playwright/test';
import { createShop, json, openCabinet } from './cabinet-shop';

/** N74 in the cabinet: the differences are listed before the stocktake is written. */
test('the cabinet lists the differences of a stocktake', async ({ browser, request }) => {
  const email = `count-${Date.now().toString(36)}@example.com`;
  const { headers, base } = await createShop(request, email);
  for (const [name, stockQuantity] of [
    ['Pasta matowa', 33],
    ['Olejek do brody', 8],
  ])
    await json(
      await request.post(`${base}/products`, {
        headers,
        data: { name, stockQuantity, priceGrosze: 3995 },
      }),
    );
  const page = await openCabinet(browser, email, 390);
  await page.goto('/pl/app/shop');
  const products = page.getByTestId('products');
  await products.getByRole('button', { name: 'Inwentaryzacja', exact: true }).click();
  const box = products.getByTestId('stocktake');
  const differences = box.getByTestId('stocktake-differences');
  await expect(differences).toHaveCount(0);
  await box.getByLabel('Na półce — Olejek do brody').fill('7');
  await expect(differences.getByRole('listitem')).toHaveText(
    /Olejek do brody · powinno być 8.*7 · −1/,
  );
  if (process.env.STOCK_SHOTS)
    await box.screenshot({ path: `${process.env.STOCK_SHOTS}/n74-cabinet-390.png` });
  await box.getByRole('button', { name: 'Zapisz inwentaryzację' }).click();
  await expect(products.getByTestId('stocktake-done')).toBeVisible();
  await page.context().close();
});
