import type { Location, Member, Staff } from '@beauty/api-client';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function setup(request: APIRequestContext) {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const team = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const staff = team.find((s) => s.displayName === 'EJ Staff')!;
  return { salon, headers, base, staff };
}

async function open(page: Page, refreshToken: string, section: string) {
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    refreshToken,
  );
  await page.goto(preview());
  await openBusinessMenu(page, section);
  const fontSize = () =>
    page.locator('body').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await fontSize()).toBeCloseTo(before * 2, 1);
}

test('J012 owner saves service and product rates and switches to progressive steps', async ({
  page,
  request,
}) => {
  const { salon, headers, base, staff } = await setup(request);
  const name = 'Aleksandra Konstantynopolitańczykowianeczka-Wojciechowska';
  await expect(
    await request.post(base + '/staff', { headers, data: { displayName: name, serviceIds: [] } }),
  ).toBeOK();
  await open(page, (await salon.login('owner')).refreshToken, 'Raporty');
  await page.getByTestId('report-open-team').click();
  const section = page.getByTestId('report-commissions');
  await section.getByRole('button', { name: 'Ustaw prowizje' }).click();
  for (const [person, rate] of [
    [name, '12,5'],
    [staff.displayName, '45'],
  ] as const) {
    await section.getByLabel('Usługi % — ' + person).fill(rate);
    await section.getByLabel('Produkty % — ' + person).fill('10');
    const save = section.getByRole('button', { name: 'Zapisz prowizję — ' + person });
    await expectAuditTextFits(save);
    const row = section.getByText(person, { exact: true }).locator('..');
    await save.click();
    await expect(row.getByRole('status')).toHaveText('Zapisano.');
  }
  await page.getByRole('button', { name: '‹ Raporty', exact: true }).click();
  await page.getByRole('button', { name: '‹ Wróć', exact: true }).click();
  await openBusinessMenu(page, 'Zespół i grafik');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(staff.displayName).click();
  await button('Z usług 45%').click();
  await button('Według obrotu').click();
  await page.getByLabel('od zł 2').fill('13 000');
  await page.getByLabel('Z usług % 2').fill('50');
  await button('Nowy procent naliczaj od całego obrotu').click();
  await page.getByRole('radio', { name: /Tylko od nadwyżki/ }).click();
  await button('Zapisz').click();
  await expectAuditTextFits(button('Z usług 45–50%'));
  await expect(button('Z kosmetyków 10%')).toBeVisible();
  const rates = await json<{ staff: unknown[] }>(
    await request.get(base + '/reports/rate-steps', { headers }),
  );
  expect(rates.staff).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        displayName: name,
        commissionPercent: 12.5,
        productCommissionPercent: 10,
      }),
      expect.objectContaining({
        staffId: staff.id,
        productCommissionPercent: 10,
        ratePlan: {
          wholeMonth: false,
          steps: [
            { fromGrosze: 0, percent: 45 },
            { fromGrosze: 1300000, percent: 50 },
          ],
        },
      }),
    ]),
  );
});

test('J012 specialist saves a large monthly goal and switches between paid and empty statements', async ({
  page,
  request,
}) => {
  const { salon, headers, base, staff } = await setup(request);
  const members = await json<Member[]>(await request.get(salon.base + '/members', { headers }));
  const employee = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + employee.membershipId + '/permissions', {
      headers,
      data: {
        version: employee.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
  await expect(
    await request.put(base + '/reports/commissions/' + staff.id, {
      headers,
      data: { commissionPercent: 12.5 },
    }),
  ).toBeOK();
  const start = new Date(salon.today + 'T10:00:00Z');
  start.setUTCDate(start.getUTCDate() - 1);
  await expect(
    await request.post(base + '/appointments', {
      headers,
      data: {
        staffId: staff.id,
        serviceId: staff.serviceIds[0],
        start: start.toISOString(),
        alreadyHappened: true,
        allowOutsideHours: true,
        paid: true,
        customer: { name: 'Jan J012', phone: '' },
      },
    }),
  ).toBeOK();
  const session = await salon.login('staff');
  await open(page, session.refreshToken, 'Moja analiza');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Ustaw cel').click();
  await page.getByRole('textbox', { name: 'Cel na miesiąc' }).fill('1000000');
  await button('Zapisz').click();
  await expectAuditTextFits(page.getByText(/^Cel 1\s?000\s?000/));
  const own = { Authorization: 'Bearer ' + session.accessToken };
  expect(await json(await request.get(base + '/my-analysis', { headers: own }))).toMatchObject({
    goal: { amountGrosze: 100000000 },
  });
  await button('‹ Więcej').click();
  await openBusinessMenu(page, 'Raporty');
  await page.getByTestId('report-open-team').click();
  const card = page.getByRole('heading', { name: 'Moje rozliczenie' }).locator('..');
  // Statements start on last month. Yesterday belongs there on the first of a month.
  if (!salon.today.endsWith('-01')) {
    await expect(card.getByRole('status')).toHaveText('Brak wizyt w tym miesiącu');
    await button('Moje rozliczenie, Następny miesiąc').click();
  }
  const payout = card.getByText(/Do wypłaty · 10,00/);
  await expect(payout).toBeVisible();
  await expect(card).toContainText(/Przychód z usług80,00/);
  await expectAuditTextFits(card);
  await button('Moje rozliczenie, Poprzedni miesiąc').click();
  await expect(card.getByRole('status')).toHaveText('Brak wizyt w tym miesiącu');
  await expect(payout).toHaveCount(0);
  await button('Moje rozliczenie, Następny miesiąc').click();
  await expect(payout).toBeVisible();
});
