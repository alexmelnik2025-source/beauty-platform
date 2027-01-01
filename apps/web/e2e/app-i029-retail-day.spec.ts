import type {
  Location,
  Member,
  Product,
  ProductList,
  SalonReport,
  Staff,
  StaffStatement,
} from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
});

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const largeText = { content: '* { -webkit-text-size-adjust: 200% !important }' };

test('I029: returning the specialist sale restores stock and leaves only the walk-in sale', async ({
  request,
  page: staff,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const date = salon.today;
  const locations: Location[] = await json(
    await request.get(salon.base + '/locations', { headers }),
  );
  const location = locations[0]!;
  const base = salon.base + '/locations/' + location.id;
  const team: Staff[] = await json(await request.get(base + '/staff', { headers }));
  const seller = team.find((s) => s.userId)!;
  const members: Member[] = await json(await request.get(salon.base + '/members', { headers }));
  const member = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + member.membershipId + '/permissions', {
      headers,
      data: {
        version: member.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
  await expect(
    await request.put(base + '/reports/commissions/' + seller.id, {
      headers,
      data: { commissionPercent: 40, productCommissionPercent: 12.5 },
    }),
  ).toBeOK();
  await expect(
    await request.post(base + '/appointments', {
      headers,
      data: {
        serviceId: seller.serviceIds[0],
        staffId: seller.id,
        start: new Date(zonedToInstant(date, 0, location.timezone)).toISOString(),
        customer: { name: 'Jan I029', phone: '+48500600929' },
        alreadyHappened: true,
        paid: true,
        paymentMethod: 'card',
      },
    }),
  ).toBeOK();
  const product: Product = await json(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Wosk I029', priceGrosze: 1997, stockQuantity: 3, inSalonShop: true },
    }),
  );
  const account = await salon.login('staff');
  const owner = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const client = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const business = await serveApp('mobile-business');
  const shop = await serveApp('mobile-client');
  async function openSale(page: Page, refreshToken: string) {
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      refreshToken,
    );
    await page.goto(business.url);
    await page.addStyleTag(largeText);
    await page.getByRole('tab', { name: page === staff ? 'Więcej' : 'Sklep', exact: true }).click();
    if (page === staff) await button(page, 'Sklep').click();
    await button(page, page === staff ? 'Sprzedaż' : 'Sprzedaj').click();
  }
  async function pay(page: Page, method: string) {
    await button(page, method).click();
    await button(page, /^Sprzedano ·/).click();
    await expect(page.getByRole('heading', { name: /^Sprzedano za/ })).toBeVisible();
  }
  async function check(staffCount: number, streetCount: number, productCommissionGrosze: number) {
    const quantity = staffCount + streetCount;
    const totalGrosze = quantity * 1997;
    const [stock, report, statement]: [ProductList, SalonReport, StaffStatement] =
      await Promise.all([
        request.get(base + '/products', { headers }).then(json),
        request.get(base + '/reports?from=' + date + '&to=' + date, { headers }).then(json),
        request
          .get(base + '/my-statement?month=' + date.slice(0, 7), {
            headers: { Authorization: 'Bearer ' + account.accessToken },
          })
          .then(json),
      ]);
    expect(stock.products).toContainEqual(
      expect.objectContaining({ id: product.id, stockQuantity: 3 - quantity }),
    );
    const share = { productsGrosze: staffCount * 1997, productCommissionGrosze };
    expect(statement).toMatchObject(share);
    expect(report.payouts).toContainEqual(
      expect.objectContaining({
        staffId: seller.id,
        productCommissionPercent: 12.5,
        ...share,
        commissionGrosze: 3200,
        payoutGrosze: 3200 + productCommissionGrosze,
      }),
    );
    // The paid 80 PLN haircut always leaves 32 PLN for the specialist and 48 PLN for the owner.
    expect(report.ownerEarningsGrosze).toBe(4800 + totalGrosze - productCommissionGrosze);
    expect(report.products).toMatchObject({ quantity, totalGrosze });
    const payments = [];
    if (staffCount) payments.push({ method: 'blik', amountGrosze: staffCount * 1997 });
    if (streetCount) payments.push({ method: 'cash', amountGrosze: streetCount * 1997 });
    if (quantity)
      expect(report.counterSales).toEqual({ sales: payments.length, totalGrosze, payments });
    else expect(report.counterSales).toBeUndefined();

    await client.goto(shop.url + '/pl/b/' + location.slug);
    await client.addStyleTag(largeText);
    await client.getByRole('tab', { name: 'Sklep', exact: true }).click();
    const item = button(client, /^Wosk I029/);
    await expect(item).toBeVisible();
    if (quantity === 3) await expect(item).toHaveAccessibleName(/Chwilowo brak/);
    else await expect(item).not.toHaveAccessibleName(/Chwilowo brak/);
  }
  let enabled: Location | undefined;
  try {
    enabled = await json(
      await request.patch(base, {
        headers,
        data: {
          version: location.version,
          onlineBookingEnabled: true,
          bookingTerms: 'Regulamin I029',
          privacyPolicy: 'Prywatność I029',
        },
      }),
    );

    await check(0, 0, 0);
    await openSale(staff, account.refreshToken);
    await button(staff, 'Dodaj: Wosk I029').click();
    await button(staff, 'Dodaj: Wosk I029').click();
    await button(staff, /^Dalej ·/).click();
    await button(staff, /^Jan I029/).click();
    await expect(staff.getByText('✓ Zaliczy się Tobie')).toBeVisible();
    await pay(staff, 'BLIK');
    await expect(staff.getByText('zostało 1', { exact: true })).toBeVisible();
    // 39.94 PLN at 12.5% rounds once to 4.99 PLN.
    await check(2, 0, 499);

    await openSale(owner, (await salon.login('owner')).refreshToken);
    await button(owner, 'Dodaj: Wosk I029').click();
    await button(owner, /^Dalej ·/).click();
    await expect(button(owner, 'Kupujący: Z ulicy')).toBeVisible();
    await pay(owner, 'Gotówka');
    await expect(owner.getByText('zostało 0', { exact: true })).toBeVisible();
    await check(2, 1, 499);

    await button(staff, 'Anuluj sprzedaż').click();
    await staff
      .getByTestId('visit-correction')
      .getByRole('button', { name: 'Anuluj sprzedaż' })
      .click();
    await expect(staff.getByRole('heading', { name: 'Sprzedaż anulowana' })).toBeVisible();
    await check(0, 1, 0);
  } finally {
    business.server.close();
    shop.server.close();
    await owner.close();
    await client.close();
    if (enabled)
      await expect(
        await request.patch(base, {
          headers,
          data: { version: enabled.version, onlineBookingEnabled: false },
        }),
      ).toBeOK();
  }
});
