import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });
test('the owner can compare both methods, save steps and restore a fixed service rate', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const path = '**' + auditBase + '/reports/commissions';
  const base = {
    staffId: 'staff',
    displayName: 'Anna',
    active: true,
    commissionPercent: 45,
    productCommissionPercent: 10,
  };
  const writes: unknown[] = [];
  for (const name of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({ json: { staff: [base] } }),
  );
  await page.route(path + '/staff', (r) => {
    expect(r.request().method()).toBe('PATCH');
    const change = r.request().postDataJSON();
    writes.push(change);
    return r.fulfill({ json: { staff: [{ ...base, ...change, monthServicesGrosze: 1450000 }] } });
  });
  await page.goto(url());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await openBusinessMenu(page, 'Zespół i grafik');
  await button('Anna').click();
  await button('Z usług 45%').click();
  await button('Według obrotu').click();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field('od PLN 2').fill('13 000');
  await field('Z usług % 2').fill('50');
  await button('+ Dodaj próg').click();
  await field('od PLN 3').fill('16000');
  await field('Z usług % 3').fill('55');
  await expect(page.getByText(/8\s?800 PLN/)).toBeVisible();
  await page.getByRole('radio', { name: /Tylko od nadwyżki/ }).click();
  await expect(page.getByText(/7\s?350 PLN/)).toBeVisible();
  await button('Zapisz').click();
  await expect(page.getByText(/Jeszcze 1\s?500 PLN do 55%/)).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '90');
  expect(writes).toEqual([
    {
      ratePlan: {
        wholeMonth: false,
        steps: [
          { fromGrosze: 0, percent: 45 },
          { fromGrosze: 1300000, percent: 50 },
          { fromGrosze: 1600000, percent: 55 },
        ],
      },
    },
  ]);
  await button('Z usług 45–55%').click();
  await button('Usuń próg 3').click();
  await expect(field('od PLN 3')).toHaveCount(0);
  await button('Stały').click();
  await button('Zapisz').click();
  await expect(button('Z usług 45%')).toBeVisible();
  expect(writes[1]).toEqual({ commissionPercent: 45 });
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});

test('a specialist sees only personal progress and the top-up without editing rates', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({
      json: {
        staff: [
          {
            staffId: 'staff',
            displayName: 'Anna',
            active: true,
            commissionPercent: 45,
            productCommissionPercent: 10,
            ratePlan: {
              wholeMonth: true,
              steps: [
                { fromGrosze: 0, percent: 45 },
                { fromGrosze: 1300000, percent: 50 },
                { fromGrosze: 1600000, percent: 55 },
              ],
            },
            monthServicesGrosze: 1450000,
          },
        ],
      },
    }),
  );
  await page.route('**' + auditBase + '/reports/day-summary?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    expect(params.get('withSteps')).toBe('1');
    return r.fulfill({
      json: {
        date: params.get('date'),
        scope: 'own',
        staff: [
          {
            id: 'staff',
            name: 'Anna',
            services: [{ id: 'cut', name: 'Cut', quantity: 1, amountGrosze: 8000 }],
            commissionPercent: 50,
            commissionGrosze: 68600,
            monthTopUpGrosze: 64600,
            productsQuantity: 0,
            productsGrosze: 0,
            productCommissionGrosze: 0,
            productCommissionPercent: 10,
            tipsGrosze: 0,
            totalGrosze: 8000,
            payoutGrosze: 68600,
          },
        ],
        payments: [],
        totalGrosze: 8000,
        ownerShareGrosze: null,
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, 'Mój profil');
  await expect(page.getByText(/Jeszcze 1\s?500 PLN do 55%/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Z usług/ })).toHaveCount(0);
  await page.reload();
  await page.getByTestId('calendar-summary-action').click();
  const panel = page.getByTestId('day-money');
  await expect(panel).toContainText('686,00');
  await expect(panel).toContainText('40,00');
  await expect(panel).toContainText(/Dopłata za miesiąc.*646,00/);
  await expect(panel).not.toContainText('Napiwki');
  await expect(panel).not.toContainText('80,00');
});
