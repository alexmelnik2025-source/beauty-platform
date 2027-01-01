import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits } from './audit-business';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { openBusinessMenu, openBusinessTeamHours, serveApp } from './mobile-app';
import { expectHours, setHours } from './schedule-form';

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  permissions: ['clipboard-read', 'clipboard-write'],
});

async function read(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

async function registerOwner(request: APIRequestContext) {
  const email = `j024-${randomUUID()}@example.com`;
  const credentials = { email, password: randomUUID() };
  await expect(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { ...credentials, name: 'Anna Nowak' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const session = await read(
    await request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { ...credentials, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  return { email, headers, refreshToken: session.refreshToken as string };
}

for (const sparse of [false, true]) {
  test(`J024: salon settings, working hours and booking link — ${sparse ? 'no contacts, long name, 200% text' : 'regular salon'}`, async ({
    page,
    request,
  }) => {
    const { email, headers, refreshToken } = await registerOwner(request);
    const org = await read(
      await request.post('/v1/organizations', { headers, data: { name: 'Studio J024' } }),
    );
    const locations = `/v1/organizations/${org.id}/locations`;
    const name = sparse ? 'Studio ' + 'Fryzjerskie'.repeat(8) : 'Studio Anna';
    const contacts = sparse ? { phone: null, email: null } : { phone: '+48600100200', email };
    const salon = await read(
      await request.post(locations, {
        headers,
        data: {
          name,
          ...contacts,
          addressLine: 'Bema 91',
          city: 'Warszawa',
          postalCode: '01-233',
        },
      }),
    );
    const path = `${locations}/${salon.id}`;
    const staff = await read(
      await request.post(path + '/staff', { headers, data: { displayName: 'Anna' } }),
    );
    const hours = `${path}/staff/${staff.id}/working-hours`;
    const app = await serveApp('mobile-business');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByLabel(name, { exact: true });
    const save = async () => {
      await expectAuditTextFits(button(pl.salon.save));
      await button(pl.salon.save).click();
      await expect(page.getByText(pl.salon.saved, { exact: true })).toBeVisible();
    };
    try {
      await page.addInitScript((refresh: string) => {
        localStorage.setItem('beauty.business.refreshToken', refresh);
        Object.defineProperty(Navigator.prototype, 'share', {
          value: undefined,
          configurable: true,
        });
      }, refreshToken);
      await page.goto(app.url);
      await openBusinessMenu(page, pl.navigation.settings);
      await page.getByRole('button', { name: /^Dane salonu/ }).click();
      await expect(field(pl.salon.name)).toHaveValue(name);
      if (sparse) {
        const size = () =>
          field(pl.salon.name).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const normal = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        expect(await size()).toBeCloseTo(normal * 2, 1);
      }
      const addressLine = sparse ? 'Aleja ' + 'Wiosenna'.repeat(24) : 'Rynek 5';
      await field(pl.salon.address).fill(addressLine);
      await field(pl.salon.city).fill('Łódź');
      await field(pl.salon.postalCode).fill('90-001');
      await save();
      await button('‹ ' + pl.navigation.settings).click();
      await page.getByRole('button', { name: /^Zasady rezerwacji/ }).click();
      const rules = sparse
        ? { minLeadMinutes: 0, bookingHorizonDays: 365, clientCancelDeadlineMinutes: 10080 }
        : { minLeadMinutes: 90, bookingHorizonDays: 45, clientCancelDeadlineMinutes: 180 };
      const w = pl.settings.rules;
      for (const [rule, unit, amount] of [
        [w.lead, w.units.minute, rules.minLeadMinutes],
        [w.horizon, '', rules.bookingHorizonDays],
        [w.deadline, w.units.hour, rules.clientCancelDeadlineMinutes / 60],
      ] as const) {
        await page.getByRole('button', { name: new RegExp('^' + rule) }).click();
        await button(pl.settings.other).click();
        if (unit) await page.getByRole('radio', { name: unit, exact: true }).click();
        await page.getByRole('textbox', { name: w.amount, exact: true }).fill(String(amount));
        await button(pl.settings.done).click();
      }
      await save();
      const legal = {
        bookingTerms: 'Regulamin salonu Anna',
        privacyPolicy: 'Polityka salonu Anna',
      };
      if (!sparse) {
        await button('‹ ' + pl.navigation.settings).click();
        const l = pl.settings.legal;
        await button(l.title).click();
        for (const [title, text] of [
          [l.terms, legal.bookingTerms],
          [l.privacy, legal.privacyPolicy],
        ] as const) {
          await page.getByRole('button', { name: new RegExp('^' + title) }).click();
          await button(l.edit).click();
          await field(title).fill(text);
          await button(pl.salon.save).click();
          await expect(button(pl.salon.save)).toHaveCount(0);
          await button('‹ ' + pl.settings.back).click();
        }
        await button('‹ ' + pl.navigation.settings).click();
        await page.getByRole('button', { name: /^Rezerwacja online/ }).click();
        await page.getByRole('switch', { name: pl.salon.online }).check();
        await save();
      }
      expect(await read(await request.get(path, { headers }))).toMatchObject({
        onlineBookingEnabled: !sparse,
        ...(!sparse ? legal : {}),
        name,
        ...contacts,
        addressLine,
        city: 'Łódź',
        postalCode: '90-001',
        ...rules,
      });

      await button('‹ ' + pl.navigation.settings).click();
      await button(pl.salon.back).click();
      await openBusinessTeamHours(page);
      await button('Anna').click();
      await setHours(page, 'poniedziałek', '10:15', '18:45');
      await expectHours(page, 'poniedziałek', '10:15', '18:45');
      await button(pl.schedule.saveWeek).click();
      await expect(page.getByText(pl.schedule.weekSaved, { exact: true })).toBeVisible();
      expect((await read(await request.get(hours, { headers }))).weekly).toContainEqual({
        weekday: 1,
        intervals: [{ start: '10:15', end: '18:45' }],
      });

      await button(pl.schedule.back).click();
      await button(pl.schedule.back).click();
      await button(pl.team.back).click();
      await openBusinessMenu(page, pl.bookingLink.open);
      await button(`Udostępnij: ${name}`).click();
      await expect(page.getByText(pl.bookingLink.copied, { exact: true })).toBeVisible();
      const short = await page.evaluate(() => navigator.clipboard.readText());
      expect(new URL(short).pathname).toBe(`/s/${salon.slug}`);
      await button('Więcej').click();
      await expectAuditTextFits(page.getByText(new RegExp(`/pl/b/${salon.slug}$`)));
      await button(`${pl.bookingLink.share}: ${name}`).click();
      await expect(page.getByText(pl.bookingLink.copied, { exact: true })).toHaveCount(2);
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(new URL(copied).pathname).toBe(`/pl/b/${salon.slug}`);
    } finally {
      app.server.close();
    }
  });
}
