import type { Location, Member, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ extraHTTPHeaders: freshAddress(), viewport: { width: 320, height: 900 } });

for (const wholeMonth of [false, true]) {
  test(`H044: changing the service rate preserves past fixed, product and stepped payouts (${wholeMonth ? 'whole month' : 'above threshold'})`, async ({
    page,
    request,
  }) => {
    const salon = await createRoleSalon(request);
    const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
    const [location] = await json<Location[]>(
      await request.get(salon.base + '/locations', { headers }),
    );
    const base = salon.base + '/locations/' + location!.id;
    const staff = await json<Staff[]>(await request.get(base + '/staff', { headers }));
    const person = staff.find((s) => s.displayName === 'EJ Staff')!;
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

    const rates = base + '/reports/commissions/' + person.id;
    const set = async (data: object) => {
      await expect(await request.patch(rates, { headers, data })).toBeOK();
    };
    const last = addDays(salon.today.slice(0, 7) + '-01', -1);
    const first = addDays(last, -1);
    const fixed = addDays(last.slice(0, 7) + '-01', -1);
    function sql(statement: string) {
      execFileSync('psql', [
        (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        statement,
      ]);
    }
    // The API accepts walk-ins only for today and yesterday. Move just these paid fixtures.
    async function visit(day: string, hour: number) {
      const booked = await json<{ id: string }>(
        await request.post(base + '/appointments', {
          headers,
          data: {
            staffId: person.id,
            serviceId: person.serviceIds[0],
            start: addDays(salon.today, -1) + 'T' + hour + ':00:00Z',
            alreadyHappened: true,
            allowOutsideHours: true,
            paid: true,
            paymentMethod: 'cash',
            customer: { name: 'Jan H044', phone: '+48500600444' },
          },
        }),
      );
      sql(`UPDATE appointment SET start_at='${day}T10:00Z',end_at='${day}T10:30Z',
      blocked_until='${day}T10:30Z',paid_at='${day}T10:30Z' WHERE id='${booked.id}'`);
      return booked;
    }
    await set({ commissionPercent: 42.5 });
    await set({ productCommissionPercent: 10 });
    await visit(fixed, 11);
    await set({
      ratePlan: {
        wholeMonth,
        steps: [
          { fromGrosze: 0, percent: 40 },
          { fromGrosze: 10000, percent: 50 },
        ],
      },
    });
    // Simulate the plan having been saved last month without depending on today's day number.
    sql(
      `UPDATE payroll.staff_rate_step SET from_month='${last.slice(0, 7)}' WHERE staff_id='${person.id}'`,
    );
    const sale = await visit(first, 12);
    const product = await json<{ id: string }>(
      await request.post(base + '/products', {
        headers,
        data: { name: 'Wosk H044', priceGrosze: 5000, stockQuantity: 1 },
      }),
    );
    await expect(
      await request.post(base + '/appointments/' + sale.id + '/products', {
        headers,
        data: { productId: product.id },
      }),
    ).toBeOK();
    await visit(last, 13);

    const specialist = await salon.login('staff');
    await expect(
      await page.request.post('/v1/auth/refresh', {
        headers: { cookie: 'bp_refresh=' + specialist.refreshToken },
        data: {},
      }),
    ).toBeOK();
    async function summary(day: string, services: RegExp, payout: RegExp) {
      await page.goto('/pl/app/calendar?date=' + day);
      await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
      await page.getByRole('button', { name: 'Podsumowanie dnia' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('day-summary-commission')).toHaveText(services);
      if (day === first)
        await expect(dialog.getByTestId('day-summary-product-commission')).toHaveText(
          /^5,00\s*zł$/,
        );
      await expect(dialog.getByTestId('day-summary-payout')).toHaveText(payout);
      await expect(dialog).not.toContainText('EJ Colleague');
    }
    async function history() {
      await summary(fixed, /^34,00\s*zł$/, /^34,00\s*zł$/);
      // The 50 zł product earns 5 zł but does not advance the service threshold.
      await summary(first, /^32,00\s*zł$/, /^37,00\s*zł$/);
      // Whole month: 160 × 50% minus the 32 already earned. Otherwise 20 × 40% + 60 × 50%.
      if (wholeMonth) await summary(last, /^48,00\s*zł$/, /^48,00\s*zł$/);
      else await summary(last, /^38,00\s*zł$/, /^38,00\s*zł$/);
    }
    await history();
    await set({ commissionPercent: 60 });
    const current = await json<{
      staff: { staffId: string; commissionPercent: number; productCommissionPercent: number }[];
    }>(
      await request.get(base + '/reports/rate-steps', {
        headers: { Authorization: 'Bearer ' + specialist.accessToken },
      }),
    );
    expect(current.staff).toEqual([
      expect.objectContaining({
        staffId: person.id,
        commissionPercent: 60,
        productCommissionPercent: 10,
      }),
    ]);
    await history();
  });
}
