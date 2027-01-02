import { randomUUID } from 'node:crypto';
import type { Location, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import type { Calendar } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const phone = {
  viewport: { width: 320, height: 844 },
  locale: 'pl-PL',
  timezoneId: 'Europe/Warsaw',
  isMobile: true,
};
test.use({
  ...phone,
  extraHTTPHeaders: freshAddress(),
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function doubleText(page: Page) {
  await page.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const prop of ['font-size', 'line-height']) {
          const size = rule.style.getPropertyValue(prop);
          if (size.endsWith('px')) rule.style.setProperty(prop, parseFloat(size) * 2 + 'px');
        }
      }
  });
}

test('I034: ten minutes offline preserve both calendars and a client cancellation retries once', async ({
  browser,
  page: client,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const staff = (await json<Staff[]>(await request.get(base + '/staff', { headers }))).find(
    (s) => s.userId,
  )!;
  const email = 'i034-' + randomUUID() + '@example.com';
  const date = addDays(salon.today, 1);
  const { id } = await json<{ id: string }>(
    await request.post(base + '/appointments', {
      headers,
      data: {
        staffId: staff.id,
        serviceId: staff.serviceIds[0],
        start: new Date(zonedToInstant(date, 900, 'Europe/Warsaw')).toISOString(),
        customer: { name: 'Mira I034', email, phone: '+48600123434' },
      },
    }),
  );
  const read = async () =>
    json<{ status: string; version: number }>(
      await request.get(base + '/appointments/' + id, { headers }),
    );
  async function confirmedIds() {
    const calendar = await json<Calendar>(
      await request.get(base + '/calendar', { headers, params: { from: date, to: date } }),
    );
    return calendar.appointments
      .filter((a) => a.status === 'confirmed')
      .map((a) => a.id)
      .sort();
  }
  const original = await confirmedIds();
  expect(original).toHaveLength(3);
  expect(original).toContain(id);
  const before = await read();
  expect(before.status).toBe('confirmed');
  await expect(
    await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania/);
  const { token } = await json<{ token: string }>(
    await request.post('/v1/client/auth/verify', {
      data: { email, code: /\b(\d{6})\b/.exec(mail.text)![1], clientType: 'mobile' },
    }),
  );
  const app = await serveApp('mobile-client');
  const business = await serveApp('mobile-business');
  const desks = await Promise.all(
    ['staff', 'owner'].map(() => browser.newPage({ ...phone, extraHTTPHeaders: freshAddress() })),
  );
  const pages = [client, ...desks];
  const visit = (page: Page) => page.getByRole('button', { name: /Mira I034 · EJ Cut( · .+)?$/ });
  async function checkDay(page: Page, cancelled = false) {
    await expect(
      page.getByRole('button', { name: /EJ Own Client · EJ Cut( · .+)?$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /EJ Other Client · EJ Cut( · .+)?$/ }),
    ).toBeVisible();
    if (cancelled) await expect(visit(page)).toHaveCount(0);
    else await expect(visit(page)).toContainText('15:00');
  }
  try {
    // The fixture's two earlier visits are tomorrow. Put the phone clocks at noon on that shift.
    await Promise.all(
      pages.map((page) =>
        page.clock.install({ time: new Date(zonedToInstant(date, 720, 'Europe/Warsaw')) }),
      ),
    );
    await Promise.all(
      desks.map(async (page, index) => {
        const session = await salon.login(index === 0 ? 'staff' : 'owner');
        await seedBusinessLocale(page);
        await page.addInitScript(
          (value) => localStorage.setItem('beauty.business.refreshToken', value),
          session.refreshToken,
        );
        await page.goto(business.url);
        await checkDay(page);
        await doubleText(page);
      }),
    );
    await client.addInitScript(
      (value) => localStorage.setItem('beauty.client.session', value),
      token,
    );
    await client.goto(app.url);
    await openClientTab(client, 'visits');
    const clientVisit = client.getByRole('button', { name: /^15:00 .*EJ Cut, Studio EJ/ });
    await clientVisit.click();
    const t = DICTIONARIES.pl;
    await client.getByRole('button', { name: t.visit.cancel, exact: true }).click();
    const dialog = client.getByRole('alertdialog', { name: t.visit.cancel });
    await expect(dialog).toContainText('15:00');
    await doubleText(client);
    const writes: string[] = [];
    client.on('request', (req) => {
      if (req.url().endsWith('/appointments/' + id + '/cancel'))
        writes.push(req.headers()['idempotency-key']!);
    });
    await Promise.all(pages.map((page) => page.context().setOffline(true)));
    await dialog.getByRole('button', { name: t.visit.cancelYes }).click();
    const retry = dialog.getByRole('button', { name: t.retry });
    await expect(retry).toBeEnabled();
    // A single ten-minute jump would fire the periodic calendar refresh only once.
    for (let tick = 0; tick < 20; tick++) {
      await Promise.all(pages.map((page) => page.clock.fastForward(30_000)));
    }
    await expect(dialog.getByRole('alert')).toHaveText(t.error.network);
    await expect(dialog).toContainText('15:00');
    for (const page of desks) {
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await checkDay(page);
    }
    for (const page of pages)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    expect(await read()).toMatchObject({ status: 'confirmed', version: before.version });
    expect(await confirmedIds()).toEqual(original);
    expect(writes).toHaveLength(1);
    const key = writes[0];
    expect(key).toBeTruthy();
    await Promise.all(pages.map((page) => page.context().setOffline(false)));
    // Reconnecting alone must not submit the cancellation.
    await Promise.all(pages.map((page) => page.clock.fastForward(31_000)));
    for (const page of desks) {
      await expect(page.getByTestId('offline-banner')).toHaveCount(0);
      await checkDay(page);
    }
    await expect(retry).toBeEnabled();
    expect(writes).toEqual([key]);
    expect(await read()).toMatchObject({ status: 'confirmed', version: before.version });

    await retry.click();
    await expect(client.getByText(t.visits.status.cancelled, { exact: true })).toBeVisible();
    await client.getByRole('button', { name: t.visit.back, exact: true }).click();
    await expect(client.getByText(t.visits.emptyUpcoming)).toBeVisible();
    await expect(clientVisit).toHaveCount(0);
    await client.getByRole('tab', { name: visitCopy.pl.pastTab }).click();
    await expect(clientVisit).toHaveCount(1);
    await expect(clientVisit).toContainText(t.visits.status.cancelled);
    await Promise.all(
      desks.map(async (page) => {
        await page.clock.fastForward(31_000);
        await expect(page.getByTestId('offline-banner')).toHaveCount(0);
        await checkDay(page, true);
      }),
    );
    expect(writes).toEqual([key, key]);
    expect(await confirmedIds()).toEqual(original.filter((other) => other !== id));
    expect(await read()).toMatchObject({ status: 'cancelled', version: before.version + 1 });
  } finally {
    await Promise.all(desks.map((page) => page.close()));
    app.server.close();
    business.server.close();
  }
});
