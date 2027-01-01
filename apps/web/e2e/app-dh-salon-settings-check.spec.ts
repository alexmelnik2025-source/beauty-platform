import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { enlargeText } from './app-audit-client-fixture';
import { openCourier, openShopSettings } from './shop-screens';
const url = useAuditPreview();
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function press(control: Locator) {
  await expect(control).toHaveAccessibleName(/\S/);
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await control.click();
}

function emptyReport(url: URL) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    services: [],
    categories: [],
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}

for (const [locale, role, width] of [
  ['pl', 'owner', 320],
  ['en', 'manager', 390],
  ['uk', 'owner', 390],
  ['ru', 'manager', 320],
] as const) {
  test.describe(locale + ' ' + role, () => {
    test.use({ locale, viewport: { width, height: 820 }, isMobile: true });
    const t = DICTIONARIES[locale];
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, role);
      await page.goto(url());
      await enlargeText(
        page
          .getByRole('tab', { name: t.navigation.more, exact: true })
          .getByText(t.navigation.more),
        width,
      );
    });
    if (locale === 'pl')
      test('lost salon reply and concurrent edit keep the right version', async ({ page }) => {
        let current = await page.evaluate(async (path) => (await fetch(path)).json(), auditBase);
        const versions: number[] = [];
        await page.route('**/v1/organizations/org/locations', (r) =>
          r.fulfill({ json: [current] }),
        );
        await page.route(base, (r) => {
          if (r.request().method() === 'GET') return r.fulfill({ json: current });
          const patch = r.request().postDataJSON();
          versions.push(patch.version);
          if (versions.length === 4) {
            current = {
              ...current,
              version: 5,
              bookingTerms: 'New terms',
              privacyPolicy: 'New policy',
            };
            return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          }
          current = { ...current, ...patch, version: current.version + 1 };
          if (versions.length === 2) current.city = 'Gdynia';
          return versions.length < 3 ? r.abort() : r.fulfill({ json: current });
        });
        await page.getByRole('tab', { name: t.navigation.more }).click();
        await button(page, t.navigation.settings).click();
        await button(page, t.navigation.salonDetails).click();
        const city = page.getByRole('textbox', { name: t.salon.city, exact: true });
        const save = button(page, t.salon.save);
        for (const value of ['Kraków', 'Łódź']) {
          await city.fill(value);
          await press(save);
          await expect(page.getByTestId('offline-banner')).toBeVisible();
          await save.click();
          if (value === 'Łódź') {
            await expect(page.getByText(t.salon.changedMeanwhile)).toBeVisible();
            await expect(city).toHaveValue(value);
            await save.click();
          }
          await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
        }
        await button(page, '‹ ' + t.navigation.settings).click();
        await button(page, t.salon.online).click();
        const online = page.getByRole('switch', { name: t.salon.online, exact: true });
        await online.click();
        await save.click();
        await expect(page.getByText(t.salon.changedMeanwhile)).toBeVisible();
        await expect(online).not.toBeChecked();
        await expect(page.getByText(t.salon.onlineOff, { exact: true })).toBeVisible();
        await online.click();
        await save.click();
        await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
        expect(current.onlineBookingEnabled).toBe(true);
        expect(versions).toEqual([1, 2, 3, 4, 5]);
      });
    if (locale === 'pl')
      test('product commission retry verifies the rate without another write', async ({ page }) => {
        const person = {
          staffId: 'anna',
          displayName: 'Anna',
          active: true,
          commissionPercent: 40,
          productCommissionPercent: 5,
        };
        let writes = 0;
        await page.route(base + '/reports?*', (r) =>
          r.fulfill({ json: emptyReport(new URL(r.request().url())) }),
        );
        await page.route(base + '/reports/commissions', (r) =>
          r.fulfill({ json: { staff: [person] } }),
        );
        await page.route(base + '/reports/commissions/anna', (r) => {
          writes++;
          expect(r.request().postDataJSON()).toEqual({ productCommissionPercent: 12.5 });
          person.productCommissionPercent = 12.5;
          return r.abort();
        });
        await page.getByRole('tab', { name: t.navigation.more }).click();
        await button(page, t.reports.open).click();
        await page.getByTestId('report-open-team').click();
        await button(page, t.reports.commissionsSet).click();
        const rate = page.getByRole('textbox', {
          name: t.reports.commissionProducts + ' % — Anna',
        });
        await rate.fill('12,5');
        const save = button(page, fill(t.reports.commissionSaveFor, { name: 'Anna' }));
        await press(save);
        await expect(rate).toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByRole('alert')).toHaveText(t.offline.title);
        await save.click();
        await expect(page.getByText(t.reports.commissionSaved, { exact: true })).toBeVisible();
        await expect(save).toBeDisabled();
        expect(writes).toBe(1);
      });
    if (locale === 'en')
      test('shipping keeps the draft after conflict and verifies the lost response', async ({
        page,
      }) => {
        await page.route(base + '/products', (r) =>
          r.fulfill({ json: { products: [], sold30Days: [] } }),
        );
        let current = await page.evaluate(async (path) => (await fetch(path)).json(), auditBase);
        const writes: unknown[] = [];
        await page.route(base, (r) => {
          if (r.request().method() === 'GET') return r.fulfill({ json: current });
          const patch = r.request().postDataJSON();
          writes.push(patch);
          if (writes.length === 1) {
            current = { ...current, version: 2 };
            return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          }
          current = { ...current, ...patch, version: 3 };
          return r.abort();
        });
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await openShopSettings(page);
        await openCourier(page);
        await press(page.getByRole('switch', { name: t.shipping.enable }));
        const fields = [t.shipping.price, t.shipping.threshold, t.shipping.note].map((name) =>
          page.getByRole('textbox', { name }),
        );
        const values = ['12,50', '70', 'Courier'];
        for (const [i, input] of fields.entries()) await input.fill(values[i]!);
        const save = page.getByRole('button', { name: t.shipping.save });
        await press(save);
        await expect(page.getByText('! ' + t.error.generic)).toBeVisible();
        for (const [i, input] of fields.entries()) await expect(input).toHaveValue(values[i]!);
        await save.click();
        await expect(page.getByTestId('offline-banner')).toBeVisible();
        await save.click();
        await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
        expect(writes).toEqual(
          [1, 2].map((version) => ({
            version,
            shopFulfillment: ['pickup_at_salon', 'shipping'],
            shippingPriceGrosze: 1250,
            freeShippingFromGrosze: 7000,
            shippingNote: 'Courier',
          })),
        );
      });
    if (locale === 'uk')
      test('failed inventory refresh retries only the read', async ({ page }) => {
        const product = {
          id: 'wax',
          name: 'Wax',
          supplier: null,
          catalogProductId: null,
          inMarketplace: false,
          lowStock: false,
          priceGrosze: 1000,
          active: true,
          stockQuantity: 3,
          lowStockAt: null,
          purchasePriceGrosze: null,
          barcode: null,
          inSalonShop: false,
        };
        let writes = 0,
          failed = false;
        await page.route(base + '/products', (r) => {
          if (writes && !failed) {
            failed = true;
            return r.fulfill({ status: 503, json: {} });
          }
          return r.fulfill({ json: { products: [product], sold30Days: [] } });
        });
        await page.route(base + '/products/wax', (r) => {
          writes++;
          product.inSalonShop = true;
          return r.fulfill({ json: product });
        });
        await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
        await button(page, product.name).click();
        const toggle = page.getByRole('switch', { name: simpleShopWords[locale].salon });
        await expect(toggle).not.toBeChecked();
        await press(toggle);
        await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
        await press(button(page, t.retry));
        await expect(toggle).toBeChecked();
        expect(writes).toBe(1);
      });
    if (locale === 'ru')
      test('gallery checks missing replies before uploading, moving or removing again', async ({
        page,
      }) => {
        let ids = ['a'];
        let uploads = 0;
        await page.route(base + '/photos', (r) => {
          if (r.request().method() === 'GET')
            return r.fulfill({ json: ids.map((id) => ({ id, url: '/photo/' + id })) });
          uploads++;
          ids.push('b');
          return r.abort();
        });
        await page.route(base + '/photos/order', (r) => {
          ids = r.request().postDataJSON().ids;
          return r.abort();
        });
        await page.route(base + '/photos/b', (r) => {
          ids = ['a'];
          return r.abort();
        });
        await page.getByRole('tab', { name: t.navigation.more }).click();
        await button(page, t.navigation.settings).click();
        await button(page, t.salon.photos).click();
        const chooser = page.waitForEvent('filechooser');
        await press(button(page, t.salon.photoAdd));
        await (
          await chooser
        ).setFiles({
          name: 'one.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
        await press(button(page, t.day.refresh));
        expect(uploads).toBe(1);
        const photo = (n: string) => fill(t.salon.photo, { n });
        await press(button(page, t.salonProfile.setCover + ' · ' + photo('2')));
        await expect(page.getByRole('img', { name: photo('1'), exact: true })).toHaveAttribute(
          'src',
          /photo\/b$/,
        );
        await expect(page.getByRole('alert')).toHaveCount(0);
        await button(page, t.salon.photoRemove + ': ' + photo('1')).click();
        await button(page, t.salon.photoRemoveYes + ': ' + photo('1')).click();
        await expect(page.getByText(t.salon.photoRemoved, { exact: true })).toBeVisible();
      });
  });
}
