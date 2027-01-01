import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test('a new owner sets up a salon and receives the first online booking', async ({
  page,
  request,
  browser,
}) => {
  const run = Date.now().toString(36);
  const email = `owner-f025-${run}@example.com`;
  const password = 'e2e-password-123';
  const salon = `Studio F025 ${run}`;
  const customer = `client-f025-${run}@example.com`;

  await expect(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'Ewa' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.getByLabel('Nazwa firmy').fill(salon);
  await page.getByLabel('Ulica i numer').fill('Testowa 25');
  await page.getByLabel('Miasto').fill('Warszawa');
  await page.getByLabel('Kod pocztowy').fill('01-233');
  await page.getByRole('button', { name: 'Utwórz salon' }).click();

  const steps = page.getByRole('region', { name: 'Pierwsze kroki' });
  const nextStep = async (left: number, name: RegExp) => {
    await expect(steps.getByRole('link')).toHaveCount(left);
    await steps.getByRole('link', { name }).click();
  };
  const dialog = page.getByRole('dialog');
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  await nextStep(5, /Dodaj usługę/);
  await page.getByRole('button', { name: '+ Dodaj usługę' }).first().click();
  await dialog.getByLabel(/^Nazwa(?! kategorii)/).fill('Strzyżenie F025');
  await dialog.getByLabel(/^Cena \(zł\)/).fill('90');
  await dialog.locator('form.form').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto('/pl/app/calendar');
  await nextStep(4, /Dodaj specjalistę/);
  await page.getByRole('button', { name: '+ Dodaj specjalistę' }).first().click();
  await dialog.getByLabel('Imię widoczne dla klientów').fill('Kasia');
  await expect(dialog.getByLabel('Strzyżenie F025')).toBeChecked();
  await dialog.locator('#hours-0-0-start').fill('10:00');
  await save.click();
  await expect(dialog).toHaveCount(0);

  const saveSettings = async () => {
    await save.click();
    await expect(page.getByText('Zapisano', { exact: true })).toBeVisible();
  };
  await page.goto('/pl/app/calendar');
  await nextStep(2, /Uzupełnij dane firmy do regulaminu/);
  // The salon writes its own texts instead of completing the base ones.
  for (const [name, text] of [
    ['Regulamin rezerwacji', 'Rezerwacja jest bezpłatna.'],
    ['Polityka prywatności', `Administratorem danych jest ${salon}.`],
  ] as const) {
    const legal = page.getByRole('group', { name, exact: true });
    await legal.getByRole('button', { name: 'Zmień tekst' }).click();
    await legal.getByRole('textbox', { name, exact: true }).fill(text);
  }
  await saveSettings();
  await page.goto('/pl/app/calendar');
  await nextStep(1, /Włącz rezerwację/);
  const online = page.getByLabel('Przyjmuj rezerwacje online');
  await online.check();
  await saveSettings();
  const link = await page.getByLabel('Link dla klientów').inputValue();

  const bookFirstVisit = async () => {
    const client = await browser.newPage({
      extraHTTPHeaders: freshAddress(),
      viewport: { width: 320, height: 844 },
    });
    try {
      await client.goto(link);
      await expect(client.getByRole('heading', { name: salon })).toBeVisible();
      await client.getByRole('button', { name: /Strzyżenie F025/ }).click();
      await client.getByRole('button', { name: /Kasia/ }).click();
      const slot = client.locator('.times button').first();
      const time = await slot.innerText();
      await slot.click();
      await client.getByLabel('Imię i nazwisko').fill('Anna Testowa');
      await client.getByLabel('Telefon').fill('600 100 225');
      await client.getByLabel('E-mail').fill(customer);
      await client.getByLabel(/Akceptuję regulamin rezerwacji/).check();
      await client.getByRole('button', { name: 'Wyślij kod' }).click();
      const codeMail = await waitForEmail(customer, /Kod potwierdzenia/);
      await client.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(codeMail.text)![1]!);
      const confirmed = client.waitForResponse('**/public/holds/*/confirm');
      await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
      await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
      const { appointment }: { appointment: { date: string; time: string } } = await (
        await confirmed
      ).json();
      expect(appointment.time).toBe(time);
      return { date: appointment.date, time };
    } finally {
      await client.close();
      // Keep the new salon out of the public catalogue used by subsequent tests.
      await online.uncheck();
      await saveSettings();
    }
  };

  const { date, time } = await bookFirstVisit();
  await page.goto(`/pl/app/calendar?date=${date}`);
  const visit = page.getByRole('button', { name: /Anna Testowa/ });
  await expect(visit).toHaveCount(1);
  await visit.click();
  await expect(dialog).toContainText('Strzyżenie F025');
  await expect(dialog).toContainText('Kasia');
  await expect(dialog).toContainText(time);
  await expect(dialog).toContainText('+48600100225');
});
