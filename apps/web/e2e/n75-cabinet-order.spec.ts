import { expect, test } from '@playwright/test';
import { createShop, json, openCabinet } from './cabinet-shop';

/** N75 in the cabinet: a draft with its reason, marked as sent by a person, received in parts. */
test('the cabinet keeps an order and receives it in parts', async ({ browser, request }) => {
  const email = `order75-${Date.now().toString(36)}@example.com`;
  const { headers, base } = await createShop(request, email);
  for (const [name, stockQuantity, lowStockAt] of [
    ['Pasta matowa', 3, 12],
    ['Olejek do brody', 2, 5],
    ['Mydło', 40, null],
  ] as const)
    await json(
      await request.post(`${base}/products`, {
        headers,
        data: { name, stockQuantity, lowStockAt, priceGrosze: 3995, supplier: 'Dostawca A' },
      }),
    );
  const page = await openCabinet(browser, email, 1280);
  await page.goto('/pl/app/shop');
  const products = page.getByTestId('products');
  await products.getByTestId('products-order-panel').locator('summary').first().click();
  const card = products.getByTestId('order-card');
  const quantity = card.getByLabel('Ile zamówić — Pasta matowa');
  await expect(quantity).toHaveValue('10');
  await expect(card.getByTestId('order-line')).toHaveCount(2);
  await card.getByLabel('Sztuk w kartonie — Pasta matowa').fill('12');
  await expect(quantity).toHaveValue('12');
  await card.getByText('Dlaczego 12').click();
  await expect(card).toContainText(
    '13 szt., żeby było więcej niż 12 − 3 wolnych = 10. Karton ma 12 szt.',
  );
  await card.getByRole('button', { name: 'Zapisz szkic' }).click();
  await expect(card.getByText('Szkic zapisany.')).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = (await card.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    if (process.env.STOCK_SHOTS)
      await card.screenshot({ path: `${process.env.STOCK_SHOTS}/n75-cabinet-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // The draft is there for everybody who opens the page.
  await page.reload();
  await products.getByTestId('products-order-panel').locator('summary').first().click();
  await expect(quantity).toHaveValue('12');
  await card.getByRole('button', { name: 'Oznacz jako wysłane' }).click();
  const sent = card.getByTestId('order-sent');
  await expect(sent).toContainText('w drodze 16');
  await expect(quantity).toHaveValue('0');

  await sent.getByRole('button', { name: 'Przyjmij z tego zamówienia' }).click();
  const delivery = products.getByTestId('delivery');
  await expect(delivery.getByLabel('Przyszło — Pasta matowa')).toHaveValue('12');
  await expect(delivery.getByLabel('Przyszło — Mydło')).toHaveCount(0);
  await delivery.getByLabel('Przyszło — Olejek do brody').fill('2');
  await expect(delivery.getByTestId('delivery-missing')).toHaveText(
    'Brakujące sztuki (2) zostaną „w drodze”.',
  );
  await delivery.getByRole('button', { name: 'Przyjmij dostawę (14 szt.)' }).click();
  await expect(products.getByTestId('delivery-done')).toBeVisible();
  await expect(sent).toContainText('w drodze 2');
  await sent.getByRole('button', { name: 'Reszta nie przyjdzie' }).click();
  await sent.getByRole('button', { name: 'Reszta nie przyjdzie' }).click();
  await expect(sent).toHaveCount(0);
  const list = await json<{ products: { name: string; stockQuantity: number }[] }>(
    await request.get(`${base}/products`, { headers }),
  );
  expect(Object.fromEntries(list.products.map((x) => [x.name, x.stockQuantity]))).toEqual({
    'Pasta matowa': 15,
    'Olejek do brody': 4,
    Mydło: 40,
  });
  await page.context().close();
});
