import { expect, test } from '@playwright/test';

const cut = {
  id: 'cut',
  name: 'Strzyżenie krótkie',
  durationMinutes: 45,
  priceGrosze: 8000,
  priceFromGrosze: 8000,
  priceToGrosze: 9500,
};
const beard = { ...cut, id: 'beard', name: 'Broda', priceToGrosze: 8000 };

for (const width of [320, 390, 1280]) {
  test(`salon service opens specialist selection at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let categorized = true;
    await page.route('**/v1/public/locations/ni-salon', (route) =>
      route.fulfill({
        json: {
          slug: 'ni-salon',
          name: 'Salon NI',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          categories: categorized ? [{ id: 'hair', name: 'Włosy' }] : [],
          services: [beard, { ...cut, categoryId: categorized ? 'hair' : null }],
          staff: ['Anna', 'Ewa'].map((displayName, i) => ({
            id: displayName,
            displayName,
            serviceIds: ['cut', 'beard'],
            rating: null,
            prices: i ? [{ serviceId: 'cut', priceGrosze: 9500 }] : [],
          })),
        },
      }),
    );
    await page.goto('/pl/b/ni-salon');
    await page.addStyleTag({ content: 'html { font-size: 130% }' });
    const list = page.locator('#booking-services');
    await page.getByRole('link', { name: 'Zarezerwuj' }).click();
    await expect(list).toBeFocused();
    await expect(list.getByRole('heading')).toHaveText(['Włosy', 'Inne']);
    const card = list.locator('.service-card').filter({ hasText: cut.name });
    const select = card.getByRole('button', { name: /Strzyżenie krótkie/ });
    // Phone check 08.12: "od 80 zł" — the currency's sign, no ",00" on whole amounts.
    await expect(select).toHaveText(/45 min.*od 80\s*zł/);
    await expect(list.getByRole('button', { name: /Broda/ })).not.toContainText(/od \d/);
    await expect(list.getByText('Wszyscy specjaliści')).toHaveCount(0);
    const prices = card.locator('.price-rows');
    await expect(prices).toBeHidden();
    await card.getByText('Ceny specjalistów', { exact: true }).click();
    await expect(prices.getByRole('listitem').nth(0)).toContainText(/Anna\D*80\s*zł/);
    await expect(prices.getByRole('listitem').nth(1)).toContainText(/Ewa\D*95\s*zł/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await select.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[aria-current="step"]')).toHaveText('Specjalista');
    await expect(page.getByRole('heading', { name: cut.name })).toBeVisible();
    await expect(page.getByRole('button', { name: /Ewa/ })).toContainText(/95\s*zł/);
    await page.getByRole('button', { name: 'Wstecz' }).click();
    await expect(select).toBeVisible();
    categorized = false;
    await page.reload();
    await expect(select).toBeVisible();
    await expect(list.getByRole('heading')).toHaveCount(0);
  });
}
