import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const demo = resolve('../api/scripts/demo-gestalt');
const photo = (name: string) => resolve(demo, 'images', name + '.jpg');
const service = 'Strzyżenie krótkie';
const caption = 'Krótkie cięcie Iliana';

// Also decode the image: a broken image can still have a visible box and the right URL.
async function imageSource(image: Locator) {
  await image.scrollIntoViewIfNeeded();
  await expect(image).toBeVisible();
  return image.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    return img.getAttribute('src')!;
  });
}

test('C8: owner manages salon, service and portfolio photos on the Polish site', async ({
  page,
  browser,
}) => {
  const salon: { slug: string; email: string; organizationId: string; locationId: string } =
    JSON.parse(
      execFileSync(process.execPath, [resolve(demo, 'index.mjs'), '--e2e'], { encoding: 'utf8' }),
    );
  const menu = page.locator('nav.menu');
  const nav = (name: string) => menu.getByRole('link', { name, exact: true }).click();
  const gallery = page.locator('#salon-photos');
  const pictures = gallery.getByRole('img');
  const dialog = page.getByRole('dialog');
  let number = 0;
  async function shot(view: Page, name: string, focus: Locator) {
    await focus.scrollIntoViewIfNeeded();
    await view.screenshot({
      path: 'e2e/screenshots/lj-' + String(++number).padStart(2, '0') + '-' + name + '.png',
    });
  }
  async function order(images: Locator, expected: string[]) {
    await expect(images).toHaveCount(expected.length);
    for (const [i, src] of expected.entries())
      await expect(images.nth(i)).toHaveAttribute('src', src);
  }

  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login?via=code');
  await page.getByLabel('E-mail', { exact: true }).fill(salon.email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
  await page.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(mail.text)![1]!);
  const login = page.waitForResponse('**/v1/auth/code/verify');
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  const { accessToken } = await (await login).json();
  const client = await browser.newPage({ locale: 'pl-PL' });
  try {
    await page.waitForURL('**/pl/app/calendar');
    await shot(page, 'signed-in', menu);
    await nav('Dane salonu');
    await expect(pictures).toHaveCount(1);
    const original = await imageSource(pictures.first());
    await shot(page, 'salon', gallery);
    const profile = page
      .locator('details')
      .filter({ has: page.locator('summary').filter({ hasText: 'Uzupełnij profil' }) });
    const status = (name: string, done: boolean) =>
      expect(
        profile.getByRole('link', {
          name: name + ' — ' + (done ? 'zrobione' : 'do zrobienia'),
          exact: true,
        }),
      ).toBeVisible();
    await status('Zdjęcia salonu (co najmniej 3)', false);
    await status('Zdjęcia usług', false);
    await status('Przykłady prac', false);
    await shot(page, 'initial-profile', profile);

    await gallery
      .getByLabel('Dodaj zdjęcia')
      .setInputFiles(['Alexandr', 'Ilian', 'Nazar'].map(photo));
    await expect(pictures).toHaveCount(4);
    const [a, b, c] = (await Promise.all([1, 2, 3].map((i) => imageSource(pictures.nth(i))))) as [
      string,
      string,
      string,
    ];
    expect(new Set([original, a, b, c]).size).toBe(4);
    await shot(page, 'upload-three', gallery);
    await gallery.getByRole('button', { name: 'Przesuń wcześniej 3' }).click();
    await order(pictures, [original, b, a, c]);
    await shot(page, 'reorder', gallery);
    await gallery
      .getByRole('listitem')
      .nth(3)
      .getByRole('button', { name: 'Ustaw jako okładkę' })
      .click();
    await order(pictures, [c, original, b, a]);
    await expect(gallery.getByRole('listitem').first()).toContainText('Okładka salonu');
    await shot(page, 'cover', gallery);
    await gallery.getByRole('button', { name: 'Usuń zdjęcie 2' }).click();
    const saved = [c, b, a];
    await order(pictures, saved);
    await shot(page, 'delete', gallery);

    await nav('Usługi');
    const names = page.locator('button.list-row strong');
    await expect(page.getByText(service, { exact: true })).toBeVisible();
    await shot(page, 'services', page.getByText(service, { exact: true }));
    const services = await names.allTextContents();
    const sources = new Map<string, string>();
    for (const name of services) {
      await page
        .getByRole('button')
        .filter({ has: page.getByText(name, { exact: true }) })
        .click();
      await dialog.getByLabel('Dodaj zdjęcie', { exact: true }).setInputFiles(photo('Ilya'));
      const img = dialog.getByAltText(name, { exact: true });
      sources.set(name, await imageSource(img));
      await shot(page, 'service-' + sources.size, img);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await nav('Zespół i grafik');
    await shot(page, 'team', page.getByText('Ilian', { exact: true }));
    await page
      .getByRole('button')
      .filter({ has: page.getByText('Ilian', { exact: true }) })
      .click();
    const works = dialog
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Przykłady prac' }) });
    await shot(page, 'staff-portfolio', works.getByRole('heading'));
    await works.getByRole('combobox').selectOption({ label: service });
    await works.getByLabel('Podpis').fill(caption);
    await works.getByLabel('Dodaj pracę').setInputFiles(photo('Ilian'));
    await expect(works.locator('figcaption')).toHaveText(caption + ' · ' + service);
    const work = await imageSource(works.getByAltText(caption));
    await shot(page, 'portfolio', works.locator('figure'));
    await page.keyboard.press('Escape');

    await client.goto('/pl/b/' + salon.slug);
    const more = client.getByTestId('salon-more');
    await shot(client, 'public-salon', more.locator('summary').first());
    await more.locator('summary').first().click();
    const publicGallery = more.getByRole('list', { name: 'Zdjęcia salonu' });
    await order(publicGallery.getByRole('img'), saved);
    for (const img of await publicGallery.getByRole('img').all()) await imageSource(img);
    await shot(client, 'public-gallery', publicGallery);
    await publicGallery.getByRole('button').first().click();
    const lightbox = client.getByRole('dialog');
    expect(await imageSource(lightbox.getByRole('img'))).toBe(c);
    await shot(client, 'public-cover', lightbox);
    await client.keyboard.press('Escape');
    await more.getByRole('list', { name: 'Ilian' }).getByRole('button', { name: caption }).click();
    expect(await imageSource(lightbox.getByRole('img'))).toBe(work);
    await expect(lightbox).toContainText(caption + ' · ' + service);
    await shot(client, 'public-portfolio', lightbox);
    await client.keyboard.press('Escape');
    for (const [name, src] of sources) {
      const row = client
        .getByRole('button')
        .filter({ has: client.getByText(name, { exact: true }) });
      expect(await imageSource(row.locator('img'))).toBe(src);
    }
    await shot(client, 'public-services', client.getByText(service, { exact: true }).first());
    await nav('Dane salonu');
    for (const label of [
      'Okładka salonu',
      'Zdjęcia salonu (co najmniej 3)',
      'Zdjęcia usług',
      'Przykłady prac',
    ])
      await status(label, true);
    await shot(page, 'completed-profile', profile);
  } finally {
    await client.close();
    // Keep this isolated demo out of subsequent catalogue searches in the shared CI database.
    await expect(
      await page.request.patch(
        '/v1/organizations/' + salon.organizationId + '/locations/' + salon.locationId,
        {
          headers: { Authorization: 'Bearer ' + accessToken },
          data: { version: 1, onlineBookingEnabled: false },
        },
      ),
    ).toBeOK();
  }
});
