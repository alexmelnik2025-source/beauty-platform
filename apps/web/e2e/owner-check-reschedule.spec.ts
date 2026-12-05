import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addDays, formatDay, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';

test.use({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: freshAddress() });

test('C3: the owner moves a GESTALT visit twice and the client opens both change emails', async ({
  page: owner,
  browser,
}) => {
  // Use the isolated demo:gestalt seed so the owner's changes cannot affect another test.
  const salon: {
    organizationId: string;
    locationId: string;
    staffId: string;
    serviceId: string;
    email: string;
    today: string;
  } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const base = `/v1/organizations/${salon.organizationId}/locations/${salon.locationId}`;
  await expect(
    await owner.request.post('/v1/auth/code', { data: { email: salon.email } }),
  ).toBeOK();
  const loginMail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
  const login = await owner.request.post('/v1/auth/code/verify', {
    data: { email: salon.email, code: /Kod: (\d{6})/.exec(loginMail.text)![1] },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  const client = await browser.newContext({ locale: 'pl-PL', timezoneId: 'Europe/Warsaw' });
  const inbox = await client.newPage();
  const address = 'le-' + randomUUID() + '@example.invalid';
  const firstDay = addDays(salon.today, 8);
  const nextDay = addDays(firstDay, 1);
  const shot = (page: Page, step: string) =>
    page.screenshot({ path: 'e2e/screenshots/le-c3-' + step + '.png' });
  let previousMessage: string | undefined;
  async function checkMail(step: string, day: string, time: string) {
    const subject = 'Twoja wizyta się zmieniła — GESTALT BARBERSHOP';
    const newMessage = async () =>
      (await listTo(address)).find((m) => m.Subject === subject && m.ID !== previousMessage);
    await expect.poll(newMessage, { timeout: 25_000 }).toBeTruthy();
    const message = (await newMessage())!;
    previousMessage = message.ID;
    await inbox.goto((process.env.MAILPIT_URL ?? 'http://localhost:8025') + '/view/' + message.ID);
    await expect(inbox.getByText(subject, { exact: true }).first()).toBeVisible();
    const body = inbox.frameLocator('#preview-html');
    const date = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeZone: 'UTC' }).format(
      new Date(day),
    );
    await expect(body.locator('p').filter({ hasText: '→' })).toContainText(`→ ${date}, ${time}–`);
    await shot(inbox, step + '-mail');
    const [visit] = await Promise.all([
      client.waitForEvent('page'),
      body.getByRole('link', { name: 'Pasuje', exact: true }).click(),
    ]);
    await expect(visit).toHaveURL(/\/pl\/m\//);
    const summary = visit.locator('.summary').first();
    await expect(summary).toContainText(time + ' · ' + formatDay(day, 'pl-PL', { short: true }));
    await expect(summary).toContainText('Strzyżenie krótkie · Ilian');
    await shot(visit, step + '-client');
    await visit.close();
  }
  try {
    await expect(
      await owner.request.post(base + '/appointments', {
        headers,
        data: {
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          start: new Date(zonedToInstant(firstDay, 660, 'Europe/Warsaw')).toISOString(),
          customer: { name: 'Mira LE', email: address, phone: '+12025550199' },
        },
      }),
    ).toBeOK();
    await owner.goto('/pl/app/calendar?date=' + firstDay);
    const event = owner.getByTestId('calendar-day').getByRole('button', { name: /Mira LE/ });
    await expect(event).toContainText('11:00–12:00');
    await event.scrollIntoViewIfNeeded();
    await shot(owner, '01-calendar');
    const box = (await event.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 12;
    await owner.mouse.move(x, y);
    await owner.mouse.down();
    await owner.mouse.move(x, y + 80, { steps: 12 });
    await owner.mouse.up();
    await expect(owner.getByTestId('drop-note')).toContainText('Przeniesiono: 12:00–13:00');
    await expect(event).toContainText('12:00–13:00');
    await shot(owner, '02-drag');
    await checkMail('03-drag', firstDay, '12:00');
    await event.click();
    const card = owner.getByRole('dialog');
    const move = card.getByRole('button', { name: 'Przenieś', exact: true });
    await expect(move).toBeVisible();
    await shot(owner, '04-card');
    await move.click();
    await card.locator('#visit-moveDate').fill(nextDay);
    await card.locator('#visit-moveTime').fill('14:30');
    await shot(owner, '05-edit');
    await card.getByRole('button', { name: 'Przenieś wizytę' }).click();
    await expect(card).toContainText('14:30');
    await card.getByRole('button', { name: 'Zamknij' }).click();
    await expect(event).toHaveCount(0);
    await owner.goto('/pl/app/calendar?date=' + nextDay);
    await expect(event).toContainText('14:30–15:30');
    await event.scrollIntoViewIfNeeded();
    await shot(owner, '06-new-day');
    await checkMail('07-card', nextDay, '14:30');
  } finally {
    await client.close();
    await expect(
      await owner.request.patch(base, {
        headers,
        data: { version: 1, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
