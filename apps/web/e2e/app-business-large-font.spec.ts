import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { openMonth, openWeek } from './calendar-panel';

const url = useAuditPreview();
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  await page.route('**/organizations/org/customers?*', (route) => route.fulfill({ json: [] }));
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  await page.route('**' + auditBase + '/reports?*', (route) =>
    route.fulfill({
      json: {
        from: '2026-12-15',
        to: '2026-12-15',
        location: { currency: 'PLN' },
        scope: 'location',
        totals: { completed: 1, paid: 1, revenueGrosze: 1000 },
        payments: [],
        tips: { totalGrosze: 0 },
      },
    }),
  );
  await page.route('**' + auditBase + '/reports/till-close?*', (route) =>
    route.fulfill({
      json: {
        date: '2026-12-15',
        currency: 'PLN',
        expectedCashGrosze: 1000,
        visitsCashGrosze: 1000,
        visitsProductsGrosze: 0,
        visitsVoucherGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        otherPayments: [],
        movements: [],
        close: null,
        unclosedDay: null,
      },
    }),
  );
  await openAuditSalon(page, url());
  const sample = tab(page, pl.navigation.calendar).getByText(pl.navigation.calendar);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
});

async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  const overflow = await control.evaluate((el) => {
    const range = document.createRange();
    const box = el.getBoundingClientRect();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (
          line.left < box.left - 1 ||
          line.right > box.right + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1
        )
          return node.textContent;
      }
    }
    return null;
  });
  expect(overflow).toBeNull();
}

async function openTab(page: Page, name: string) {
  const target = tab(page, name);
  await fits(target);
  await target.click();
  await expect(target).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([
    320, 320,
  ]);
}

test('calendar date stays readable and opens the month at double text size', async ({ page }) => {
  await openTab(page, pl.navigation.calendar);
  await openWeek(page);
  await page.getByTestId('day-2026-12-16').click();
  const date = page.getByTestId('calendar-date');
  await fits(date);
  await openMonth(page);
  await page.getByTestId('pick-2026-12-16').click();
  const add = button(page, pl.day.actions);
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.click();
  await button(page, pl.newVisit.title).click();
  await expect(page.getByRole('heading', { name: pl.newVisit.title, exact: true })).toBeVisible();
});

test('clients can open the add form and use its labelled field at double text size', async ({
  page,
}) => {
  await openTab(page, pl.clients.open);
  await fits(page.getByText(pl.clients.search, { exact: true }));
  const add = button(page, pl.clientCard.add);
  await fits(add);
  await add.click();
  await fits(page.getByText(pl.clientCard.name, { exact: true }));
  const field = page.getByRole('textbox', { name: pl.clientCard.name, exact: true });
  await fits(field);
  await field.fill('Anna');
  await expect(field).toHaveValue('Anna');
});

test('shop can open a product form at double text size', async ({ page }) => {
  await page.route('**' + auditBase + '/shop/catalog/form', (route) =>
    route.fulfill({ json: { drafts: [], marketVerified: false, shipping: false } }),
  );
  await openTab(page, pl.shop.open);
  const add = button(page, pl.products.add);
  await fits(add);
  await add.click();
  const field = page.getByRole('textbox', { name: formWords.pl.name, exact: true });
  await fits(field);
  await field.fill('Pomada');
  await expect(field).toHaveValue('Pomada');
});

test('more menu opens salon settings at double text size', async ({ page }) => {
  await openTab(page, pl.navigation.more);
  const settings = button(page, pl.navigation.settings);
  await fits(settings);
  await settings.click();
  await expect(
    page.getByRole('heading', { name: pl.navigation.settings, exact: true }),
  ).toBeVisible();
});

test('day till opens the cash count with its full field label at double text size', async ({
  page,
}) => {
  await openTab(page, pl.navigation.calendar);
  await page.getByTestId('calendar-summary-action').click();
  const till = page.getByTestId('till');
  const open = page.getByRole('button', { name: pl.day.tillClose, exact: true });
  await fits(open);
  await open.click();
  const name = fill(pl.day.tillCounted, { currency: 'zł' });
  await fits(till.getByText(name, { exact: true }));
  const field = till.getByRole('textbox', { name, exact: true });
  await fits(field);
  await field.fill('10');
  await expect(field).toHaveValue('10');
});

for (const [locale, t] of Object.entries(DICTIONARIES))
  test(`${locale}: the settings heading keeps its word whole at double text size`, async ({
    page,
  }) => {
    await page.evaluate((l) => localStorage.setItem('beauty.business.locale', l), locale);
    await page.reload();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await tab(page, t.navigation.more).click();
    await button(page, t.navigation.settings).click();
    const heading = page.getByRole('heading', { name: t.navigation.settings, exact: true });
    await fits(heading);
    await page.screenshot({ path: `test-results/settings-${locale}.png` });
    // One line box: a word broken in half would give two.
    await expect
      .poll(() =>
        heading.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }),
      )
      .toBe(1);
  });
