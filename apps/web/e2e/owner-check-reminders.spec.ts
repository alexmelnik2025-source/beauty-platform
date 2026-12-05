import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';

const capture = (page: Page, step: string) =>
  page.screenshot({ path: `e2e/screenshots/ld-c2-${step}.png` });

test('C2: owner configures both reminders and sees the client confirm from the email', async ({
  page: owner,
  browser,
}) => {
  const salon = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  ) as {
    email: string;
    slug: string;
    locationId: string;
    staffId: string;
    serviceId: string;
    today: string;
  };
  const sql = (query: string, ...variables: string[]) =>
    execFileSync(
      'psql',
      [
        process.env.DATABASE_URL!.split('?')[0]!,
        '-XAtq',
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'location=' + salon.locationId,
        ...variables.flatMap((v) => ['-v', v]),
      ],
      { input: query, encoding: 'utf8' },
    ).trim();
  const client = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  const email = 'ld-' + randomUUID() + '@example.invalid';
  const date = addDays(salon.today, 4);
  const name = 'Anna Demo LD';
  try {
    await owner.setExtraHTTPHeaders(freshAddress());
    await owner.goto('/pl/login?via=code');
    await owner.getByLabel('E-mail').fill(salon.email);
    await owner.getByRole('button', { name: 'Wyślij kod' }).click();
    const login = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
    await owner.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(login.text)![1]!);
    await owner.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
    await expect(owner.getByTestId('menu-group-salon')).toHaveText('Mój salon');
    await capture(owner, '01-moj-salon');
    await owner.getByRole('link', { name: 'Rezerwacje online', exact: true }).click();
    const notifications = owner.getByRole('button', { name: /Powiadomienia dla klientów/ });
    await expect(notifications).toBeVisible();
    await capture(owner, '02-rezerwacje-online');
    await notifications.click();
    const settings = owner.getByRole('region', { name: 'Powiadomienia dla klientów' });
    for (const [label, unit, value, step] of [
      ['Przypomnienie przed wizytą', 'Dni przed wizytą', '2', '03-days'],
      ['Przypomnienie w dniu wizyty', 'Godziny przed wizytą', '6', '04-hours'],
    ]) {
      const toggle = settings.getByRole('checkbox', { name: label, exact: true });
      await toggle.uncheck();
      await expect(settings.getByLabel(unit!)).toBeHidden();
      await toggle.check();
      await settings.getByLabel(unit!).selectOption(value!);
      await capture(owner, step!);
    }
    await owner
      .getByRole('region', { name: 'Niezapisane zmiany' })
      .getByRole('button', { name: 'Zapisz' })
      .click();
    await expect(owner.getByText('Zapisano', { exact: true }).first()).toBeVisible();
    await owner.reload();
    await expect(settings.getByLabel('Dni przed wizytą')).toHaveValue('2');
    await expect(settings.getByLabel('Godziny przed wizytą')).toHaveValue('6');
    await capture(owner, '05-saved');
    for (const [index, content, step] of [
      [0, 'Potwierdzam wizytę', '06-preview-days'],
      [1, 'Jak dojechać', '07-preview-hours'],
    ] as const) {
      await settings.getByRole('button', { name: 'Podgląd', exact: true }).nth(index).click();
      const dialog = owner.getByRole('dialog');
      await expect(dialog).toContainText('Przypomnienie o wizycie');
      await expect(dialog).toContainText(content);
      await capture(owner, step);
      await dialog.getByRole('button', { name: 'Zamknij' }).click();
    }

    await client.goto(`/pl/b/${salon.slug}?service=${salon.serviceId}&staff=${salon.staffId}`);
    await client.getByRole('button', { name: formatDay(date, 'pl-PL'), exact: true }).click();
    await client.getByRole('button', { name: '16:45', exact: true }).click();
    await client.getByLabel('Imię i nazwisko').fill(name);
    await client.getByLabel('Telefon').fill('+12025550199');
    await client.getByLabel('E-mail').fill(email);
    await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(email, /Kod potwierdzenia/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    const [booked] = await Promise.all([
      client.waitForResponse(
        (r) => r.url().endsWith('/confirm') && r.request().method() === 'POST',
      ),
      client.getByRole('button', { name: 'Potwierdź wizytę' }).click(),
    ]);
    expect(booked.ok()).toBe(true);
    const { appointment } = await booked.json();
    await expect(client.getByTestId('booked-products')).toBeVisible();
    await capture(client, '08-booking');

    // Advance only this booking's real outbox row, after verifying the configured delivery time.
    // The running API worker still builds and sends the email through SMTP.
    const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';
    const seen = new Set<string>();
    for (const [stage, interval, step] of [
      ['client_reminder_days', '2 days', '09-mail-days'],
      ['client_reminder', '6 hours', '12-mail-hours'],
    ] as const) {
      const changed = sql(
        `UPDATE notification_outbox q SET next_attempt_at = now() FROM appointment a
        WHERE a.id = :'visit'::uuid AND a.location_id = :'location'::uuid
          AND q.payload->>'appointmentId' = a.id::text AND q.type = :'stage' AND q.status = 'pending'
          AND q.next_attempt_at = ((a.start_at AT TIME ZONE 'Europe/Warsaw') - :'delay'::interval) AT TIME ZONE 'Europe/Warsaw'
        RETURNING q.id;`,
        'visit=' + appointment.id,
        'stage=' + stage,
        'delay=' + interval,
      );
      expect(changed).toMatch(/^[a-f0-9-]{36}$/);
      const next = async () =>
        (await listTo(email)).find(
          (m) => m.Subject.startsWith('Przypomnienie o wizycie') && !seen.has(m.ID),
        );
      await expect.poll(next, { timeout: 20_000 }).toBeTruthy();
      const message = (await next())!;
      seen.add(message.ID);
      await client.goto(`${mailpit}/view/${message.ID}.html`);
      if (stage === 'client_reminder_days') {
        const confirm = client.getByRole('link', { name: 'Potwierdzam wizytę' });
        await expect(confirm).toBeVisible();
        await capture(client, step);
        await confirm.click();
        await expect(client.getByText('✓ Wizyta potwierdzona', { exact: true })).toBeVisible();
        await capture(client, '10-client-confirmed');
        await owner.goto('/pl/app/calendar?date=' + date);
        const visit = owner
          .getByTestId('calendar-day')
          .getByRole('button', { name: new RegExp(name) });
        await expect(visit.getByRole('img', { name: 'Potwierdzone przez klienta' })).toHaveText(
          '✓',
        );
        await capture(owner, '11-calendar');
      } else {
        await expect(client.getByText(/Jak dojechać/)).toBeVisible();
        await expect(client.getByText(/Łopuszańska 57/)).toBeVisible();
        await capture(client, step);
      }
    }
  } finally {
    sql("UPDATE location SET online_booking_enabled = false WHERE id = :'location'::uuid;");
    await client.close();
  }
});
