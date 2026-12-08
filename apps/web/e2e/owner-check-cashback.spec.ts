import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { listTo, waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const name = 'Mira Cashback';
const phone = '+48600123987';

async function shot(page: Page, step: string) {
  await page.screenshot({ path: 'e2e/screenshots/lh-c6-' + step + '.png' });
}

async function emailCode(email: string, subject: RegExp) {
  const mail = await waitForEmail(email, subject);
  return /\b(\d{6})\b/.exec(mail.text)![1]!;
}

function sql(query: string, variables: string[]) {
  return execFileSync(
    'psql',
    [
      process.env.DATABASE_URL!.split('?')[0]!,
      '-XAtq',
      '-v',
      'ON_ERROR_STOP=1',
      ...variables.flatMap((value) => ['-v', value]),
    ],
    { input: query, encoding: 'utf8' },
  ).trim();
}

// Only advance the scheduled visit to an empty past day. The booking channel, payment
// and loyalty ledger all come from the normal app and website interactions.
async function arrive(owner: Page, location: string, visit: string, day: string) {
  expect(
    sql(
      `WITH target AS (SELECT (:'day'::date + time '12:00') AT TIME ZONE 'Europe/Warsaw' AS t)
    UPDATE appointment SET start_at=t, end_at=t+(end_at-start_at), blocked_until=t+(blocked_until-start_at)
    FROM target WHERE id=:'visit'::uuid AND location_id=:'location'::uuid AND status='confirmed' RETURNING id;`,
      ['location=' + location, 'visit=' + visit, 'day=' + day],
    ),
  ).toBe(visit);
  await owner.goto('/pl/app/calendar?date=' + day);
  await owner
    .getByTestId('calendar-day')
    .getByRole('button', { name: new RegExp(name) })
    .click();
  const card = owner.getByRole('dialog');
  await card.getByRole('button', { name: 'Przyszedł', exact: true }).click();
  return card;
}

test('C6: earn cashback in the app and spend it on a website booking', async ({
  page: owner,
  browser,
}) => {
  const salon: {
    slug: string;
    email: string;
    locationId: string;
    serviceId: string;
    staffId: string;
    today: string;
  } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const app = await serveApp('mobile-client');
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: freshAddress(),
  });
  const client = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const web = await browser.newPage({ extraHTTPHeaders: freshAddress() });
  const email = 'cashback-' + randomUUID() + '@example.invalid';
  try {
    await owner.setExtraHTTPHeaders(freshAddress());
    await owner.goto('/pl/login?via=code');
    await owner.getByLabel('E-mail').fill(salon.email);
    await owner.getByRole('button', { name: 'Wyślij kod' }).click();
    await owner
      .getByLabel('Kod z e-maila')
      .fill(await emailCode(salon.email, /Kod logowania do aplikacji salonu/));
    await owner.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
    await expect(owner.getByTestId('menu-group-salon')).toHaveText('Mój salon');
    await shot(owner, '01-moj-salon');
    await owner.locator('.sidebar').getByRole('link', { name: 'Marketing' }).click();
    const loyalty = owner
      .locator('.section-tabs')
      .getByRole('link', { name: 'Program lojalnościowy' });
    await expect(loyalty).toBeVisible();
    await shot(owner, '02-marketing');
    await loyalty.click();
    const settings = owner.locator('form', {
      has: owner.getByRole('heading', { name: 'Ustawienia programu' }),
    });
    await expect(settings).toBeVisible();
    await shot(owner, '03-program');
    await settings.getByLabel('Program włączony').check();
    await settings.getByLabel('Bonus (% od zapłaconej kwoty)').fill('5');
    await settings.getByRole('button', { name: 'Zapisz' }).click();
    await expect(settings.getByText('Zapisano')).toBeVisible();
    await shot(owner, '04-five-percent');

    // Start the preview with a real, email-verified mobile session.
    await expect(
      await mobile.request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const session = await mobile.request.post('/v1/client/auth/verify', {
      data: {
        email,
        code: await emailCode(email, /Kod logowania do Twoich wizyt/),
        clientType: 'mobile',
        locale: 'pl',
      },
    });
    await expect(session).toBeOK();
    await mobile.addInitScript(
      (token) => localStorage.setItem('beauty.client.session', token),
      (await session.json()).token,
    );
    await mobile.goto(app.url + '/pl/b/' + salon.slug);
    await mobile.getByRole('button', { name: 'Umów wizytę', exact: true }).click();
    await mobile.getByRole('button', { name: /^Trwała ondulacja,/ }).click();
    await mobile.getByRole('button', { name: /^Ilian(?:,|$)/ }).click();
    await mobile
      .getByRole('button', { name: /^\d\d:\d\d/ })
      .first()
      .click();
    await mobile.getByLabel('Imię i nazwisko').fill(name);
    await mobile.getByLabel('Telefon', { exact: true }).fill('600 123 987');
    await expect(mobile.getByRole('checkbox', { name: /Akceptuję regulamin/ })).toHaveCount(0);
    await shot(mobile, '05-app-booking');
    await mobile.getByRole('button', { name: 'Dalej', exact: true }).click();
    await mobile.getByRole('button', { name: 'Pomiń', exact: true }).click();
    const [appConfirmation] = await Promise.all([
      mobile.waitForResponse((r) => /\/client\/holds\/[^/]+\/confirm$/.test(r.url())),
      mobile.getByRole('button', { name: 'Zarezerwuj', exact: true }).click(),
    ]);
    expect(appConfirmation.ok()).toBe(true);
    await expect(mobile.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    await shot(mobile, '06-app-confirmed');

    const paid = await arrive(
      owner,
      salon.locationId,
      (await appConfirmation.json()).appointment.id,
      addDays(salon.today, -5),
    );
    await paid.getByRole('button', { name: 'Opłacono', exact: true }).click();
    await expect(paid.getByTestId('paid-chip')).toBeVisible();
    await shot(owner, '07-app-paid');

    await client.goto('/pl/c');
    await client.getByLabel('E-mail').fill(email);
    const loginMessages = async () =>
      (await listTo(email)).filter((mail) => mail.Subject.includes('Kod logowania')).length;
    const previous = await loginMessages();
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    await expect.poll(loginMessages).toBeGreaterThan(previous);
    await client.getByLabel('Kod z e-maila').fill(await emailCode(email, /Kod logowania/));
    await client.getByRole('button', { name: 'Zaloguj się' }).click();
    await client.getByRole('button', { name: 'Moje bonusy' }).click();
    const balance = client.locator('.bonus-balance');
    await expect(balance).toHaveText(/25,00\s*zł/);
    await shot(client, '08-client-balance');
    await owner.goto('/pl/app/clients');
    await owner.getByRole('button', { name: new RegExp(name) }).click();
    const account = owner.getByRole('region', { name: 'Bonusy', exact: true });
    await expect(account.locator('strong').first()).toHaveText(/25,00\s*zł/);
    await account.scrollIntoViewIfNeeded();
    await shot(owner, '09-customer-card');

    await web.goto(
      '/pl/b/' + salon.slug + '?service=' + salon.serviceId + '&staff=' + salon.staffId,
    );
    await web
      .getByRole('button', { name: formatDay(addDays(salon.today, 2), 'pl-PL'), exact: true })
      .click();
    await web.getByRole('button', { name: '16:45', exact: true }).click();
    await web.getByLabel('Imię i nazwisko').fill(name);
    await web.getByLabel('Telefon').fill(phone);
    await web.getByLabel('E-mail').fill(email);
    await web.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await web.getByRole('button', { name: 'Wyślij kod' }).click();
    await web.getByLabel('Kod z e-maila').fill(await emailCode(email, /Kod potwierdzenia/));
    const [webConfirmation] = await Promise.all([
      web.waitForResponse((r) => /\/public\/holds\/[^/]+\/confirm$/.test(r.url())),
      web.getByRole('button', { name: 'Potwierdź wizytę' }).click(),
    ]);
    expect(webConfirmation.ok()).toBe(true);
    await expect(web.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    await shot(web, '10-web-confirmed');
    const next = await arrive(
      owner,
      salon.locationId,
      (await webConfirmation.json()).appointment.id,
      addDays(salon.today, -4),
    );
    const spend = next.getByRole('button', { name: /Zapłać bonusami.*25,00/ });
    await expect(spend).toBeVisible();
    await shot(owner, '11-available');
    await spend.click();
    await expect(next.getByTestId('paid-chip')).toBeVisible();
    await shot(owner, '12-web-paid');

    await client.goto('/pl/c');
    await client.getByRole('button', { name: 'Moje bonusy' }).click();
    await expect(balance).toHaveText(/^0,00\s*zł$/);
    const card = client.locator('.bonus-card');
    await card.getByText('Historia', { exact: true }).click();
    const entries = card.locator('.history li');
    await expect(entries).toHaveCount(2);
    await expect(entries.filter({ hasText: 'Naliczenie za wizytę' })).toContainText('+25,00');
    await expect(entries.filter({ hasText: 'Płatność bonusami' })).toContainText('-25,00');
    await shot(client, '13-web-no-cashback');
  } finally {
    app.server.close();
    await Promise.all([mobile.close(), client.close(), web.close()]);
    sql("UPDATE location SET online_booking_enabled=false WHERE id=:'location'::uuid;", [
      'location=' + salon.locationId,
    ]);
  }
});
