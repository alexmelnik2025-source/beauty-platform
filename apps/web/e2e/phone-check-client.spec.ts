import { expect, test, type Page } from '@playwright/test';

/**
 * Phone check 08.12.2026 ("Moje wizyty" in a phone browser, pl, 320 and 390 px):
 * W6 — "Twoi specjaliści": the name, the service and the salon each on its own line, not run
 * together; the visit rows are not underlined; "Moje bonusy" stays on one line and every tab is
 * whole on the screen;
 * W7 — after the code sign-in the client menu says "Moje wizyty" at once, without a reload.
 * The API is stubbed: only the page's layout and the menu are checked here.
 */

const person = { id: 'phone-check-client', email: 'ola@example.com', locale: 'pl' };
const salon = {
  name: 'GESTALT BARBERSHOP',
  slug: 'phone-check-salon',
  addressLine: 'ul. Łopuszańska 57',
  city: 'Warszawa',
  postalCode: '02-232',
  phone: null,
};

function visit(id: string, days: number, status: 'confirmed' | 'completed') {
  const start = new Date(Date.now() + days * 86_400_000);
  start.setUTCHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 3_600_000);
  return {
    id,
    status,
    start: start.toISOString(),
    end: end.toISOString(),
    date: start.toISOString().slice(0, 10),
    time: '11:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    service: { id: 'cut', name: 'Strzyżenie krótkie', durationMinutes: 60, priceGrosze: 15000 },
    staff: { id: 'ilya', displayName: 'Ilya' },
    salon,
    changeableUntil: start.toISOString(),
    canChange: days > 0,
    awaitingApproval: false,
    wishes: null,
    canRate: false,
    bookAgain: { slug: salon.slug, serviceId: 'cut', staffId: 'ilya' },
  };
}

async function stubClient(page: Page, signedIn: boolean) {
  let session = signedIn;
  await page.route('**/v1/client/me', (r) =>
    session
      ? r.fulfill({ json: person })
      : r.fulfill({
          status: 401,
          json: { error: { code: 'UNAUTHORIZED', message: 'Not signed in' } },
        }),
  );
  await page.route('**/v1/client/auth/code', (r) => r.fulfill({ status: 204 }));
  await page.route('**/v1/client/auth/verify', (r) => {
    session = true;
    return r.fulfill({ json: { person } });
  });
  await page.route('**/v1/client/auth/logout', (r) => {
    session = false;
    return r.fulfill({ status: 204 });
  });
  // These share the session: an unanswered read (401) would sign the client out.
  await page.route('**/v1/client/waitlist', (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/me/marketing?*', (r) =>
    r.fulfill({ json: { text: 'Zgoda na oferty', items: [] } }),
  );
  await page.route('**/v1/client/appointments?scope=*', (r) => {
    const scope = new URL(r.request().url()).searchParams.get('scope');
    return r.fulfill({
      json: {
        items:
          scope === 'upcoming'
            ? [visit('next', 3, 'confirmed')]
            : [visit('last', -14, 'completed')],
      },
    });
  });
}

for (const width of [320, 390]) {
  test(`"Moje wizyty" reads well at ${width}px (phone check W6)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await stubClient(page, true);
    await page.goto('/pl/c');
    const specialists = page.getByRole('region', { name: 'Twoi specjaliści' });
    await expect(specialists.getByText('Ilya', { exact: true })).toBeVisible();

    // The name, the service and the salon are three lines, one under the other.
    const row = specialists.getByRole('listitem');
    const lines = row.locator('.grow > *');
    await expect(lines).toHaveCount(3);
    const ys = await lines.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    expect(ys[0]).toBeLessThan(ys[1]!);
    expect(ys[1]).toBeLessThan(ys[2]!);
    await expect(row.getByRole('link', { name: 'Umów u: Ilya' })).toBeVisible();

    // A visit is a row, not underlined text.
    const visitRow = page.locator('a.list-row', { hasText: 'Strzyżenie krótkie · Ilya' });
    await expect(visitRow).toBeVisible();
    expect(await visitRow.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');

    // "Moje bonusy" on one line, like the other tabs, every tab whole and on the screen.
    const tabs = page.getByRole('button', {
      name: /^(Nadchodzące|Historia|Moje bonusy|Ulubione)$/,
    });
    await expect(tabs).toHaveCount(4);
    const boxes = await tabs.evaluateAll((els) =>
      els.map((el) => ({
        height: el.clientHeight,
        whole: el.scrollWidth <= el.clientWidth,
        right: el.getBoundingClientRect().right,
      })),
    );
    for (const box of boxes) {
      expect(box.height).toBe(boxes[0]!.height);
      expect(box.whole).toBe(true);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    expect(boxes[0]!.height).toBeLessThan(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({ path: `e2e/screenshots/phone-check-visits-${width}.png` });
  });
}

test('signing in on "Moje wizyty" updates the menu without a reload (phone check W7)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await stubClient(page, false);
  await page.goto('/pl/c');
  const menu = page.getByRole('navigation', { name: 'Menu klienta' });
  const account = menu.getByRole('link', { name: /Zaloguj się|Moje wizyty/ });
  await expect(account).toHaveText(/Zaloguj się/);

  await page.getByLabel('E-mail', { exact: true }).fill(person.email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  await page.getByLabel('Kod z e-maila').fill('123456');
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Nadchodzące' })).toBeVisible();
  // No reload: the same page, the menu changed by itself.
  await expect(account).toHaveText('Moje wizyty');
  await expect(account).toHaveAttribute('href', '/pl/c');

  // Signing out turns it back.
  await page.getByRole('button', { name: 'Wyloguj' }).click();
  await expect(account).toHaveText(/Zaloguj się/);
});
