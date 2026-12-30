import type { Location, Member, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import type { MyAnalysis } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { expectAuditTextFits } from './audit-business';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

// Uses the real API, like app-roles-business-navigation.
test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
  locale: 'pl',
});

test('a specialist finds a past client, checks personal analysis and reads the visit notification', async ({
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
  const mine = staff.find((p) => p.displayName === 'EJ Staff')!;
  const colleague = staff.find((p) => p.displayName === 'EJ Colleague')!;
  const yesterday = addDays(salon.today, -1);
  async function record(person: Staff, name: string, phone: string) {
    return json<{ id: string }>(
      await request.post(base + '/appointments', {
        headers,
        data: {
          staffId: person.id,
          serviceId: person.serviceIds[0],
          start: yesterday + 'T10:00:00Z',
          alreadyHappened: true,
          allowOutsideHours: true,
          customer: { name, phone },
        },
      }),
    );
  }
  const own = await record(mine, 'Jan Testowy', '+48500600951');
  await record(colleague, 'Ewa Testowa', '+48500600952');
  const members = await json<Member[]>(await request.get(salon.base + '/members', { headers }));
  const employee = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + employee.membershipId + '/permissions', {
      headers,
      data: {
        version: employee.version,
        access: 'specialist',
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();

  const tokens = await salon.login('staff');
  const staffHeaders = { Authorization: 'Bearer ' + tokens.accessToken };
  const analysis = base + '/my-analysis';
  const personal = await json<MyAnalysis>(await request.get(analysis, { headers: staffHeaders }));
  expect(personal.own).toBe(true);
  async function notices(auth: typeof headers) {
    const rows = await json<{ appointmentId: string; read: boolean }[]>(
      await request.get('/v1/me/notifications?locationId=' + location!.id, { headers: auth }),
    );
    return rows.filter((row) => row.appointmentId === own.id);
  }
  expect(await notices(headers)).toEqual([]);
  expect(await notices(staffHeaders)).toMatchObject([{ read: false }]);

  const app = await serveApp('mobile-business');
  try {
    const t = DICTIONARIES.pl;
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      tokens.refreshToken,
    );
    await page.goto(app.url);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
    await more.click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await button(t.mySpace.myClients).click();
    const card = page.getByRole('button', { name: /^Jan Testowy,/ });
    await expectAuditTextFits(card);
    await expect(page.getByText('Ewa Testowa')).toHaveCount(0);
    await expect(page.getByText('EJ Own Client')).toHaveCount(0);
    const search = page.getByRole('textbox', { name: t.mySpace.clientName });
    await search.fill('Ewa');
    await expect(page.getByText(t.mySpace.nobody)).toBeVisible();
    await search.fill('Jan');
    await card.click();
    await expect(page.getByRole('heading', { name: 'Jan Testowy' })).toBeVisible();
    await button(t.clients.back).click();
    await expect(search).toHaveValue('Jan');
    await button('‹ ' + t.navigation.more).click();
    await button(t.analysis.open).click();
    await expectAuditTextFits(page.getByText(t.analysis.fewData));
    const six = page.getByRole('radio', { name: t.analysis.within.six, exact: true });
    await six.click();
    await expect(six).toBeChecked();
    const goal = t.analysis.goal;
    await button(goal.set).click();
    await page.getByRole('textbox', { name: goal.title, exact: true }).fill('4200');
    await button(goal.save).click();
    await expect(button(goal.edit)).toBeVisible();
    const overview = await json<MyAnalysis>(
      await request.get(analysis + '?staffId=' + mine.id, { headers }),
    );
    expect(overview).toMatchObject({
      own: false,
      current: personal.current,
      goal: { amountGrosze: 420_000, version: 1 },
    });
    await button('‹ ' + t.navigation.more).click();
    await button(t.notifications.open + ' (1)').click();
    await expectAuditTextFits(page.getByText(/Jan Testowy/));
    await expect(page.getByText(/Ewa Testowa/)).toHaveCount(0);
    await button(t.notifications.readAll).click();
    await expect.poll(() => notices(staffHeaders)).toMatchObject([{ read: true }]);
    await button(t.notifications.back).click();
    await expect(button(t.notifications.open)).toBeVisible();
  } finally {
    app.server.close();
  }
});
