import { randomUUID } from 'node:crypto';
import type { Location } from '@beauty/api-client';
import { expect, test } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

const viewport = { width: 320, height: 844 };
const largeText = 'html {font-size: 200% !important}';
test.use({ extraHTTPHeaders: freshAddress(), viewport });

test('staff and owner see the same client booking with wishes in their own languages', async ({
  page,
  request,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  // The specialist can see prices for their own visits only with this permission.
  const team = await request.get(salon.base + '/members', { headers });
  await expect(team).toBeOK();
  const members: { role: string; membershipId: string; version: number }[] = await team.json();
  const staff = members.find((member) => member.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + staff.membershipId + '/permissions', {
      headers,
      data: { version: staff.version, staffCategoryId: null, overrides: { viewOwnEarnings: true } },
    }),
  ).toBeOK();

  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [location] = (await locations.json()) as Location[];
  const path = salon.base + '/locations/' + location!.id;
  const enabled = await request.patch(path, {
    headers,
    data: {
      version: location!.version,
      onlineBookingEnabled: true,
      askDrink: true,
      drinks: ['coffee', 'tea'],
      bookingTerms: 'Regulamin rezerwacji H030.',
      privacyPolicy: 'Polityka prywatności H030.',
    },
  });
  await expect(enabled).toBeOK();
  const { version } = (await enabled.json()) as Location;
  try {
    const day = addDays(salon.today, 8);
    const email = 'h030-' + randomUUID() + '@example.com';
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/pl/b/' + location!.slug);
    await page.addStyleTag({ content: largeText });
    await page.getByRole('button', { name: /EJ Cut/ }).click();
    await page.getByRole('button', { name: /EJ Staff/ }).click();
    await button(formatDay(day, 'pl-PL')).click();
    await button('10:00').click();
    await page.getByLabel('Imię i nazwisko').fill('Jan Fila');
    await page.getByLabel('Telefon').fill('600 123 387');
    await page.getByLabel('E-mail').fill(email);
    const terms = page.getByLabel(/Akceptuję regulamin rezerwacji/);
    await terms.check();
    await button('Wyślij kod').click();
    const mail = await waitForEmail(email, /Kod potwierdzenia/);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    const note = 'Wrażliwa skóra głowy';
    await page.getByText('+ Dodaj życzenie').click();
    const choices = page.getByRole('region', { name: 'Twoje życzenia' });
    await choices.getByRole('button', { name: /Kawa/ }).click();
    await choices.getByRole('button', { name: /Wolę ciszę/ }).click();
    await choices.getByLabel('Coś, o czym specjalista powinien wiedzieć?').fill(note);
    const confirm = button('Potwierdź wizytę');
    await confirm.click();
    const done = page.getByRole('heading', { name: 'Do zobaczenia!' });
    await expect(done).toBeVisible();

    for (const [role, locale, title, mood, drink] of [
      ['staff', 'en', "Client's wishes", 'Prefers quiet', 'Coffee'],
      ['owner', 'ru', 'Пожелания клиента', 'Хочет тишины', 'Кофе'],
    ] as const) {
      const desk = await browser.newPage({ viewport, extraHTTPHeaders: freshAddress() });
      try {
        const { refreshToken } = await salon.login(role);
        await expect(
          await desk.request.post('/v1/auth/refresh', {
            headers: { cookie: 'bp_refresh=' + refreshToken },
            data: {},
          }),
        ).toBeOK();
        await desk.goto('/' + locale + '/app/calendar?date=' + day);
        await desk.addStyleTag({ content: largeText });
        const visit = desk.getByTestId('calendar-day').getByRole('button', { name: /Jan Fila/ });
        await expect(visit).toContainText('10:00–10:30');
        await expect(visit.getByRole('img', { name: drink, exact: true })).toBeVisible();
        await visit.click();
        const details = desk.getByRole('dialog');
        await expect(details).toContainText('Jan Fila');
        await expect(details).toContainText('EJ Cut');
        await expect(details).toContainText('EJ Staff');
        await expect(details.getByText('80,00 zł', { exact: true })).toBeVisible();
        const wishes = details.getByRole('region', { name: title });
        await expect(wishes).toContainText(mood);
        await expect(wishes).toContainText(drink);
        await expect(wishes).toContainText(note);
      } finally {
        await desk.close();
      }
    }
  } finally {
    await expect(
      await request.patch(path, { headers, data: { version, onlineBookingEnabled: false } }),
    ).toBeOK();
  }
});
