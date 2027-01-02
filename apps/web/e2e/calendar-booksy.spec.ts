import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}
async function salon(page: Page) {
  const request = page.request;
  const email = 'hh-' + randomUUID() + '@example.com',
    password = randomUUID();
  await json(
    await request.post('/v1/auth/register', { data: { email, password, name: 'Calendar owner' } }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await json(
    await request.post('/v1/auth/login', { data: { email, password, clientType: 'web' } }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const post = async (path: string, data: object) =>
    json(await request.post(path, { headers, data }));
  const org = await post('/v1/organizations', { name: 'Calendar HH' });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await post(locations, {
    name: 'Studio HH',
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
    slotStepMinutes: 15,
  });
  const base = locations + '/' + location.id;
  const service = await post(base + '/services', {
    name: 'Cut',
    durationMinutes: 30,
    priceGrosze: 7000,
  });
  const staff = await post(base + '/staff', { displayName: 'Ola', serviceIds: [service.id] });
  await expect(
    await request.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '18:00' }],
        })),
      },
    }),
  ).toBeOK();
  const day = addDays(todayIn(location.timezone), 2);
  const clientEmail = 'client-' + randomUUID() + '@example.com';
  const visit = await post(base + '/appointments', {
    serviceId: service.id,
    staffId: staff.id,
    start: new Date(zonedToInstant(day, 600, location.timezone)).toISOString(),
    customer: {
      name: 'Jan HH',
      phone: '+48600000560',
      email: clientEmail,
    },
  });
  await page.goto('/pl/app/calendar?date=' + day);
  // The first steps load after the visits and move the calendar down.
  await expect(page.getByTestId('setup-steps')).toBeVisible();
  return { base, day, visit, staff, headers, clientEmail };
}

for (const width of [1280, 390]) {
  test.describe('calendar at ' + width + 'px', () => {
    const touch = width === 390;
    test.use({
      viewport: { width, height: 900 },
      hasTouch: touch,
      extraHTTPHeaders: freshAddress(),
    });
    test('selects time, edits a reservation and saves or rolls back a resize', async ({ page }) => {
      const { base, visit, staff, headers, day, clientEmail } = await salon(page);
      const event = page.getByRole('button', { name: /Jan HH/ });
      await expect(event).toContainText('10:00–10:30');
      const cdp = await page.context().newCDPSession(page);
      async function gesture(x: number, y: number, dy?: number) {
        if (touch) {
          if (dy === undefined) {
            await page.touchscreen.tap(x, y);
            return;
          }
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y }],
          });
          // Let the long press claim the gesture before the finger starts moving.
          await page.waitForTimeout(420);
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y: y + dy }],
          });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          if (dy !== undefined) await page.mouse.move(x, y + dy, { steps: 6 });
          await page.mouse.up();
        }
      }
      async function free(minute: number, delta?: number) {
        // Two cards of first steps stand above: keep the free time clear of the bottom menu.
        if (touch) await event.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        else await event.scrollIntoViewIfNeeded();
        const rect = (await event.boundingBox())!;
        await gesture(
          rect.x + rect.width / 2,
          rect.y + ((minute - 600) * 80) / 60 + 2,
          delta === undefined ? undefined : (delta * 80) / 60,
        );
      }
      async function resize(name: RegExp, delta: number) {
        const grip = page.getByRole('slider', { name });
        await grip.scrollIntoViewIfNeeded();
        const rect = (await grip.boundingBox())!;
        await gesture(rect.x + rect.width / 2, rect.y + rect.height / 2, (delta * 80) / 60);
      }
      const dialog = page.getByRole('dialog');
      await free(660);
      await expect(dialog.getByRole('button', { name: 'Nowa wizyta' })).toBeVisible();
      await dialog.getByRole('button', { name: 'Dzień wolny / nieobecność' }).click();
      await expect(dialog.getByLabel('Początek · Data')).toHaveValue(day);
      await expect(dialog.getByLabel('Pracownik')).toHaveValue(staff.id);
      await expect(dialog).toContainText('Okres: 1 h');
      await dialog.getByRole('button', { name: 'Zamknij' }).click();
      await free(660, 30);
      await expect(dialog).toHaveAccessibleName('11:00');
      await dialog.getByRole('button', { name: 'Nowa wizyta' }).click();
      await expect(dialog.getByLabel('Godzina')).toHaveValue('11:00');
      await expect(dialog).toContainText('30 min');
      await dialog.getByRole('button', { name: 'Zamknij' }).click();
      await free(720, -60);
      await expect(dialog).toHaveAccessibleName('11:00');
      await dialog.getByRole('button', { name: 'Zablokuj czas' }).click();
      await expect(dialog.getByRole('heading')).toHaveText('Rezerwacja czasu');
      if (touch) {
        const wheel = dialog
          .getByRole('group', { name: 'Początek', exact: true })
          .getByRole('listbox', { name: 'Minuty' });
        await wheel.getByRole('option', { name: '15' }).tap();
        await expect(wheel.getByRole('option', { selected: true })).toHaveText('15');
      } else
        await dialog.getByRole('combobox', { name: 'Początek', exact: true }).selectOption('675');
      await expect(dialog).toContainText('Okres: 1 h');
      await dialog.getByLabel('Powód (opcjonalnie)').fill('Przerwa HH');
      await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
      await expect(page.getByTestId('drop-note')).toContainText('Zapisano');
      const block = page.getByRole('button', { name: 'Przerwa HH', exact: true });
      await block.click();
      await expect(dialog).toContainText('Okres: 1 h');
      await dialog.getByLabel('Powód (opcjonalnie)').fill('Przerwa Ola');
      await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
      const savedBlock = page.getByRole('button', { name: 'Przerwa Ola', exact: true });
      await expect(savedBlock).toBeVisible();
      const blockPatch = page.waitForResponse(
        (r) => r.request().method() === 'PATCH' && r.url().includes('/time-blocks/'),
      );
      await resize(/Przerwa Ola/, 15);
      expect((await blockPatch).ok()).toBe(true);
      await expect(page.getByRole('slider', { name: /Przerwa Ola/ })).toHaveAttribute(
        'aria-valuetext',
        '12:30',
      );

      const save = () =>
        page.waitForResponse(
          (r) => r.url().endsWith('/reschedule') && r.request().method() === 'POST',
        );
      const success = save();
      await resize(/Jan HH/, 30);
      expect((await success).ok()).toBe(true);
      await expect(event).toContainText('10:00–11:00');
      const refusal = save();
      await resize(/Jan HH/, 30);
      expect((await refusal).status()).toBe(409);
      await expect(page.locator('[data-staff-col]').getByRole('alert')).toBeVisible();
      await expect(event).toContainText('10:00–11:00');
      const persisted = await json(
        await page.request.get(base + '/appointments/' + visit.id, { headers }),
      );
      expect(persisted.durationMinutes).toBe(60);
      await waitForEmail(clientEmail, /Twoja wizyta się zmieniła/);
      await savedBlock.click();
      await dialog.getByRole('button', { name: 'Usuń blokadę' }).click();
      await expect(dialog.getByRole('alert')).toHaveText('Tej operacji nie można cofnąć.');
      await dialog.getByRole('button', { name: 'Usuń blokadę' }).click();
      await expect(savedBlock).toHaveCount(0);
      await free(720, 30);
      await dialog.getByRole('button', { name: 'Dzień wolny / nieobecność' }).click();
      await dialog.getByLabel('Powód (opcjonalnie)').fill('Szkolenie HH');
      await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
      await expect(page.locator('[data-staff-col]').getByText('Szkolenie HH')).toBeVisible();
    });
  });
}
