import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const shot = (page: Page, step: string) =>
  page.screenshot({ path: `e2e/screenshots/c7-${step}.png`, fullPage: true });

async function loadedPhoto(image: Locator) {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  return image.getAttribute('src');
}

test('C7: the owner changes the drink menu and sees the booked drink photo in the calendar', async ({
  page: owner,
  browser,
}) => {
  const salon = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const location = `/v1/organizations/${salon.organizationId}/locations/${salon.locationId}`;
  const client = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  await owner.setExtraHTTPHeaders(freshAddress());
  await owner.goto('/pl/login?via=code');
  await owner.getByLabel('E-mail').fill(salon.email);
  await owner.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(salon.email, /Kod logowania/);
  await owner.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(mail.text)![1]!);
  const [login] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/auth/code/verify')),
    owner.getByRole('button', { name: 'Zaloguj się', exact: true }).click(),
  ]);
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  async function updateLocation(data: Record<string, unknown>) {
    const current = await owner.request.get(location, { headers });
    await expect(current).toBeOK();
    await expect(
      await owner.request.patch(location, {
        headers,
        data: { version: (await current.json()).version, ...data },
      }),
    ).toBeOK();
  }
  try {
    // The isolated demo starts with no drinks. Give it two standard offerings.
    await updateLocation({ askDrink: true, drinks: ['coffee', 'water'] });
    await owner.getByRole('link', { name: 'Rezerwacje online', exact: true }).first().click();
    const settings = owner.getByRole('button', { name: /^Pytania przy rezerwacji/ });
    await expect(settings).toBeVisible();
    await shot(owner, '01-online-booking');
    await settings.click();
    const menu = owner.getByRole('group', { name: 'Co macie w salonie?' });
    await expect(menu.locator('input[value="Kawa"]')).toBeVisible();
    await shot(owner, '02-standard-menu');
    const drink = 'Lemoniada';
    await menu.getByRole('button', { name: 'Dodaj', exact: true }).click();
    const row = menu
      .locator('.stack')
      .filter({ has: owner.locator('input[required]') })
      .last();
    await row.getByLabel('Nazwa').fill(drink);
    const jpeg = await owner.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 192;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffeeaf';
      ctx.fillRect(0, 0, 192, 192);
      ctx.font = '96px sans-serif';
      ctx.fillStyle = '#50351c';
      ctx.textAlign = 'center';
      ctx.fillText('🍋', 96, 126);
      return canvas.toDataURL('image/jpeg').split(',')[1]!;
    });
    await row
      .getByLabel('Dodaj zdjęcie')
      .setInputFiles({
        name: 'lemoniada.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from(jpeg, 'base64'),
      });
    await loadedPhoto(row.locator('img'));
    await shot(owner, '03-custom-photo');
    await menu
      .locator('.stack')
      .filter({ has: owner.locator('input[value="Kawa"]') })
      .getByRole('button', { name: 'Usuń', exact: true })
      .click();
    await owner.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(owner.getByText('Zapisano', { exact: true })).toBeVisible();
    await owner.reload();
    await expect(menu.locator(`input[value="${drink}"]`)).toBeVisible();
    await expect(menu.locator('input[value="Kawa"]')).toHaveCount(0);
    const photo = await loadedPhoto(menu.locator('img'));
    expect(photo).toMatch(/^\/v1\/public\/photos\//);
    await shot(owner, '04-saved-menu');

    await client.goto('/pl/b/' + salon.slug);
    const service = client.getByRole('button', { name: /Strzyżenie krótkie/ });
    await expect(service).toBeVisible();
    await shot(client, '05-service');
    await service.click();
    const staff = client.getByRole('button', { name: /Ilian/ });
    await expect(staff).toBeVisible();
    await shot(client, '06-staff');
    await staff.click();
    const date = addDays(salon.today, 2);
    await client.getByRole('button', { name: formatDay(date, 'pl-PL'), exact: true }).click();
    const time = client.getByRole('button', { name: '16:45', exact: true });
    await expect(time).toBeVisible();
    await shot(client, '07-time');
    await time.click();
    const email = 'c7-' + randomUUID() + '@example.invalid';
    const name = 'Lena Demo C7';
    await client.getByLabel('Imię i nazwisko').fill(name);
    await client.getByLabel('Telefon').fill('600 123 456');
    await client.getByLabel('E-mail').fill(email);
    await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
    await shot(client, '08-details');
    await client.getByRole('button', { name: 'Wyślij kod' }).click();
    const code = await waitForEmail(email, /Kod potwierdzenia/);
    await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await shot(client, '09-code');
    await client.getByText('+ Dodaj życzenie').click();
    const tiles = client.getByRole('group', { name: 'Coś do picia?' });
    const tile = tiles.getByRole('button', { name: drink, exact: true });
    await expect(tiles.getByRole('button', { name: 'Kawa', exact: true })).toHaveCount(0);
    await expect(tiles.getByRole('button', { name: 'Woda', exact: true })).toBeVisible();
    expect(await loadedPhoto(tile.locator('img'))).toBe(photo);
    await shot(client, '10-drink-tiles');
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await shot(client, '11-selected');
    await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
    await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    await shot(client, '12-booked');

    await owner.getByRole('link', { name: 'Kalendarz', exact: true }).first().click();
    const next = owner.getByRole('button', { name: 'Następny dzień' });
    await next.click();
    await next.click();
    const visit = owner.getByTestId('calendar-day').getByRole('button', { name: new RegExp(name) });
    await expect(visit).toContainText('16:45');
    await shot(owner, '13-calendar');
    await visit.click();
    const wishes = owner.getByRole('dialog').getByRole('region', { name: 'Życzenia klienta' });
    await expect(wishes).toContainText(drink);
    expect(await loadedPhoto(wishes.locator('img'))).toBe(photo);
    await shot(owner, '14-visit-drink');
  } finally {
    await client.close();
    await updateLocation({ onlineBookingEnabled: false });
  }
});
