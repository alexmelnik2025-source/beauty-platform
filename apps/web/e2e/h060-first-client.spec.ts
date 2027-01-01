import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const largeText = { content: 'html { font-size: 200% !important }' };
const viewport = { width: 320, height: 844 };
test.use({ viewport });

test('H060: a new owner registers and sees the first online visit in the client record', async ({
  page,
  browser,
}) => {
  const run = Date.now().toString(36);
  const email = `owner-h060-${run}@example.com`;
  const password = crypto.randomUUID();
  const salon = `Studio H060 ${run}`;
  const customer = `client-h060-${run}@example.com`;

  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/register');
  await page.addStyleTag(largeText);
  await page.locator('input[name=name]').fill('Ewa');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await expect(page.getByRole('main')).toContainText(email);
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const path = /\/pl\/verify-email\?token=[^\s&]+/.exec(mail.text)![0];
  await page.goto(path);
  await page.addStyleTag(largeText);
  await page.getByRole('button', { name: 'Potwierdź adres e-mail' }).click();
  await page.getByRole('link', { name: 'Zaloguj się' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.getByLabel('Nazwa firmy').fill(salon);
  await expect(page.getByLabel('Kraj salonu')).toHaveValue('PL');
  await page.getByLabel('Ulica i numer').fill('Testowa 25');
  await page.getByLabel('Miasto').fill('Warszawa');
  await page.getByLabel('Kod pocztowy').fill('01-233');
  await page.getByRole('button', { name: 'Utwórz salon' }).click();

  const calendar = page.locator('.bottom-nav').getByRole('link', { name: 'Kalendarz' });
  const steps = page.getByRole('region', { name: 'Pierwsze kroki' });
  const nextStep = async (left: number, name: RegExp) => {
    await expect(steps.getByRole('link')).toHaveCount(left);
    await steps.getByRole('link', { name }).click();
  };
  const dialog = page.getByRole('dialog');
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });
  await nextStep(5, /Dodaj usługę/);
  await page.getByRole('button', { name: '+ Dodaj usługę' }).first().click();
  await dialog.getByLabel(/^Nazwa(?! kategorii)/).fill('Strzyżenie H060');
  await dialog.getByLabel(/^Cena \(zł\)/).fill('90');
  await dialog.locator('form.form').getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await calendar.click();
  await nextStep(4, /Dodaj specjalistę/);
  await page.getByRole('button', { name: '+ Dodaj specjalistę' }).first().click();
  await dialog.getByLabel('Imię widoczne dla klientów').fill('Kasia');
  await expect(dialog.getByLabel('Strzyżenie H060')).toBeChecked();
  await dialog.locator('#hours-0-0-start').fill('10:00');
  await save.click();
  await expect(dialog).toHaveCount(0);

  const saveSettings = async () => {
    await save.click();
    await expect(page.getByText('Zapisano', { exact: true })).toBeVisible();
  };
  await calendar.click();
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
  await calendar.click();
  await nextStep(1, /Włącz rezerwację/);
  const online = page.getByLabel('Przyjmuj rezerwacje online');
  await online.check();
  await saveSettings();
  const link = await page.getByLabel('Link dla klientów').inputValue();

  const bookFirstVisit = async () => {
    const client = await browser.newPage({
      extraHTTPHeaders: freshAddress(),
      viewport,
    });
    try {
      await client.goto(link);
      await client.addStyleTag(largeText);
      await expect(client.getByRole('heading', { name: salon })).toBeVisible();
      await client.getByRole('button', { name: /Strzyżenie H060/ }).click();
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
      const confirmation = client.waitForResponse('**/public/holds/*/confirm');
      await client.getByRole('button', { name: 'Potwierdź wizytę' }).click();
      await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
      const { appointment }: { appointment: { date: string; time: string } } = await (
        await confirmation
      ).json();
      expect(appointment.time).toBe(time);
      return { time, date: appointment.date };
    } finally {
      await client.close();
      // Keep the new salon out of the public catalogue used by subsequent tests.
      await online.uncheck();
      await saveSettings();
    }
  };

  const { time, date } = await bookFirstVisit();
  await page.locator('.bottom-nav').getByRole('link', { name: 'Klienci' }).click();
  const row = page.locator('.list .list-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Anna Testowa');
  await expect(row).toContainText('+48600100225');
  await expect(row).toContainText(customer);
  await row.click();
  const visit = dialog.locator('.history li');
  await expect(visit).toHaveCount(1);
  await expect(visit).toContainText('Strzyżenie H060');
  await expect(visit).toContainText('Kasia');
  const day = new Intl.DateTimeFormat('pl-PL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Warsaw',
  }).format(new Date(date));
  await expect(visit).toContainText(day);

  await page.goto(`/pl/app/calendar?date=${date}`);
  await page.addStyleTag(largeText);
  const booking = page.getByRole('button', { name: /Anna Testowa/ });
  await expect(booking).toHaveCount(1);
  await booking.click();
  await expect(dialog).toContainText(time);
  await expect(dialog).toContainText('Strzyżenie H060');
});
