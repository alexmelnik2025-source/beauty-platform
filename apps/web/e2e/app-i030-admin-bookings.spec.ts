import type { Location, StaffCommissions } from '@beauty/api-client';
import type { DayReport } from '../../mobile-business/src/api';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { signInForBooking } from './booking-account';
import { seedBusinessLocale } from './business-locale';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';
import { openDetails, openNewClient } from './new-visit';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
});

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const largeText = { content: '* { -webkit-text-size-adjust: 200% !important }' };

test('I030: manager books both specialists without access to owner finances', async ({
  request,
  browser,
  page,
  context,
}) => {
  const salon = await createRoleSalon(request);
  const day = addDays(salon.today, 1);
  const owner = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers: owner });
  await expect(locations).toBeOK();
  const [site] = (await locations.json()) as Location[];
  const base = salon.base + '/locations/' + site!.id;
  const reports = base + '/reports';
  const vat = reports + '/vat-settings';
  const settings = { vatPayer: true, serviceVatPercent: 8, productVatPercent: 23 };
  await expect(await request.put(vat, { headers: owner, data: settings })).toBeOK();

  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  const customer = await context.newPage();
  const specialist = await browser.newPage();
  const proprietor = await browser.newPage();
  try {
    async function start(desk: Page, role: 'owner' | 'manager' | 'staff') {
      const session = await salon.login(role);
      await seedBusinessLocale(desk);
      await desk.addInitScript((token) => {
        if (!localStorage.getItem('beauty.business.refreshToken'))
          localStorage.setItem('beauty.business.refreshToken', token);
      }, session.refreshToken);
      await desk.clock.setFixedTime(new Date(day + 'T06:00:00Z'));
      await desk.goto(business.url);
      await desk.addStyleTag(largeText);
      await expect(button(desk, /EJ Own Client · EJ Cut( · .+)?$/)).toBeVisible();
      return { Authorization: 'Bearer ' + session.accessToken };
    }
    // Separate sessions keep each calendar independent when the other roles reload.
    const manager = await start(page, 'manager');
    await start(specialist, 'staff');
    await start(proprietor, 'owner');
    const email = 'i030-' + randomUUID() + '@example.com';
    const name = 'Jan I030';
    const n = pl.newVisit;
    const visits = [
      ['EJ Staff', '09:00'],
      ['EJ Colleague', '10:00'],
    ] as const;
    for (const [index, [master, time]] of visits.entries()) {
      await button(page, pl.day.actions).click();
      await button(page, n.title).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await button(page, /^EJ Cut ·/).click();
      await button(page, master).click();
      await button(page, time).click();
      if (index === 0) {
        await openNewClient(page, n, name);
        await page.getByLabel(n.phone, { exact: true }).fill('500600930');
        await openDetails(page, n);
        await page.getByLabel(n.email, { exact: true }).fill(email);
      } else {
        await page.getByLabel(n.search, { exact: true }).fill(name);
        await button(page, /^Jan I030 ·/).click();
      }
      await button(page, n.save + ' · 80 zł').click();
      await button(page, pl.visit.back).click();

      if (index === 0) {
        await customer.goto(client.url);
        await customer.addStyleTag(largeText);
        await openVisitsSignIn(customer);
        await signInForBooking(customer, email);
      } else {
        await customer.reload();
        await customer.addStyleTag(largeText);
        await openClientTab(customer, 'visits');
      }
      const rows = button(customer, /EJ Cut, Studio EJ/);
      await expect(rows).toHaveCount(index + 1);
      for (const [person, slot] of visits.slice(0, index + 1)) {
        await expect(rows.filter({ hasText: person })).toContainText(slot);
      }
      for (const desk of [page, specialist, proprietor]) {
        if (desk !== page) {
          await desk.reload();
          await desk.addStyleTag(largeText);
        }
        await expect(button(desk, /Jan I030 · EJ Cut( · .+)?$/)).toHaveCount(index + 1);
        await button(desk, time + ' Jan I030 · EJ Cut').click();
        await expect(
          desk.getByText('30 ' + pl.visit.minutes + ' · ' + master, { exact: true }),
        ).toBeVisible();
        await button(desk, pl.visit.back).click();
      }
    }

    for (const desk of [page, proprietor]) {
      const response = desk.waitForResponse('**/reports/day-report?*');
      await desk.getByTestId('calendar-summary-action').click();
      const result = await response;
      expect(result.status()).toBe(200);
      const report: DayReport = await result.json();
      expect(report.date).toBe(day);
      const panel = desk.getByTestId('day-money');
      await expect(panel).toContainText('Przychód');
      if (desk === page) {
        expect(report.net).toBeNull();
        await expect(panel).not.toContainText(/VAT|Na czysto dla salonu/);
      } else {
        expect(report.net).toMatchObject({ vatPayer: true });
        await expect(panel).toContainText('VAT');
        await expect(panel).toContainText('Na czysto dla salonu');
      }
    }
    const commissions = reports + '/commissions';
    async function readRates(): Promise<StaffCommissions> {
      const result = await request.get(commissions, { headers: owner });
      await expect(result).toBeOK();
      return result.json();
    }
    const before = await readRates();
    expect(before.staff).toHaveLength(visits.length);
    for (const { staffId } of before.staff) {
      const change = await request.put(commissions + '/' + staffId, {
        headers: manager,
        data: { commissionPercent: 45, productCommissionPercent: 10 },
      });
      expect(change.status()).toBe(403);
    }
    expect(await readRates()).toEqual(before);
    const net = reports + '/day-net?date=' + day;
    await expect(await request.get(net, { headers: owner })).toBeOK();
    for (const path of [net, vat])
      expect((await request.get(path, { headers: manager })).status()).toBe(403);
    expect((await request.put(vat, { headers: manager, data: { vatPayer: false } })).status()).toBe(
      403,
    );
    expect(await (await request.get(vat, { headers: owner })).json()).toMatchObject(settings);
  } finally {
    await specialist.close();
    await proprietor.close();
    business.server.close();
    client.server.close();
  }
});
