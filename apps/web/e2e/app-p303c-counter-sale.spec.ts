import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';

const url = useAuditPreview();
const w = counterSaleWords.pl;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

async function payment(page: Page) {
  const salon = await counterSalon(page, 'owner');
  await page.goto(url());
  await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
  await button(page, 'Sprzedaj').click();
  const add = button(page, fill(w.more, { name: NAMES.pl.paste }));
  await add.click();
  await add.click();
  await button(page, /^Dalej · 2/).click();
  return salon;
}

test('rechecks the quantity after the stock refresh loses connection', async ({ page }) => {
  const salon = await payment(page);
  salon.refusals.push({
    code: 'PRICE_CHANGED',
    change: () => {
      salon.products[1]!.available = 1;
    },
  });
  await page.route('**/counter-sales/products', (route) => route.abort('connectionreset'), {
    times: 1,
  });
  await button(page, 'BLIK').click();
  await button(page, /^Sprzedano ·/).evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByText(w.changed)).toBeVisible();
  expect(salon.sales).toHaveLength(1);
  await expect(button(page, /^Dalej ·/)).toHaveCount(0);
  await button(page, pl.retry).last().click();
  await expect(button(page, /^Dalej · 1/)).toBeVisible();
});

test('a failed buyer search can be retried without editing the name', async ({ page }) => {
  await payment(page);
  await button(page, w.buyer + ': ' + w.street).click();
  const search = page.getByRole('textbox', { name: w.find });
  await page.route(
    '**/org/customers?**',
    (route) =>
      route.fulfill({
        status: 429,
        json: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Wait' } },
      }),
    { times: 1 },
  );
  await search.fill('Ewa');
  await expect(page.getByRole('alert')).toContainText(pl.error.tooMany);
  await expect(search).toHaveAttribute('aria-invalid', 'true');
  await expect(search).toHaveAccessibleDescription('! ' + pl.error.tooMany);
  await button(page, pl.retry).click();
  await expect(button(page, 'Ewa Nowak')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.route('**/org/customers?**', (route) => route.fulfill({ json: [] }));
  await search.fill('Zzz');
  await expect(page.getByText(w.notFound)).toBeVisible();
  await expect(button(page, 'Ewa Nowak')).toHaveCount(0);
});

test('payment labels fit at double text size', async ({ page }) => {
  await payment(page);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(button(page, 'Gotówka')).toBeVisible();
  await expectAuditTextFits(page.locator('#root'));
});
