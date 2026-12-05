import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

type Salon = {
  email: string;
  today: string;
  staffId: string;
  serviceId: string;
  organizationId: string;
  locationId: string;
};

const test = base.extend<{ salon: Salon }>({
  salon: async ({ page }, use) => {
    const salon: Salon = JSON.parse(
      execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
        encoding: 'utf8',
      }),
    );
    await page.goto('/pl/login');
    await page.getByRole('link', { name: 'Zaloguj się kodem z e-maila' }).click();
    await page.getByLabel('E-mail', { exact: true }).fill(salon.email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(salon.email, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod z e-maila').fill(/Kod: (\d{6})/.exec(mail.text)![1]!);
    const [login] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/auth/code/verify')),
      page.getByRole('button', { name: 'Zaloguj się', exact: true }).click(),
    ]);
    expect(login.ok()).toBe(true);
    const { accessToken } = await login.json();
    try {
      await page.waitForURL(/\/pl\/app\/calendar/);
      await use(salon);
    } finally {
      // Keep isolated demo salons out of public discovery for the rest of the suite.
      await expect(
        await page.request.patch(
          `/v1/organizations/${salon.organizationId}/locations/${salon.locationId}`,
          {
            headers: { Authorization: 'Bearer ' + accessToken },
            data: { version: 1, onlineBookingEnabled: false },
          },
        ),
      ).toBeOK();
    }
  },
});

async function drag(page: Page, target: Locator, touch: boolean, dy: number) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (touch) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + dy }],
      });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await session.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 8 });
    await page.mouse.up();
  }
}

for (const width of [1280, 390]) {
  const touch = width === 390;
  test.describe(`owner calendar at ${width}px`, () => {
    test.use({
      viewport: { width, height: 900 },
      hasTouch: touch,
      extraHTTPHeaders: freshAddress(),
    });
    test('reserves, resizes and moves time, deletes it, then books and extends a visit', async ({
      page,
      salon,
    }) => {
      const shot = (step: string) =>
        page.screenshot({ path: `e2e/screenshots/c4-${width}-${step}.png` });
      const day = addDays(salon.today, 8); // Beyond the seeded visits, within regular hours.
      await page.goto('/pl/app/calendar?date=' + day);
      const column = page.locator(`[data-staff-col="${salon.staffId}"][data-col-date="${day}"]`);
      const work = column.locator('.work');
      const dialog = page.getByRole('dialog');
      const block = column.getByRole('button', { name: 'Przerwa C4', exact: true });
      const grip = column.getByRole('slider', { name: /Przerwa C4/ });
      const visit = column.getByRole('button', { name: /Jan Kalendarz/ });
      // Ilian works 10:00–18:00. Select 11:00 on the real time grid.
      async function selectTime() {
        const grid = column.getByRole('button', { name: /Nowa wizyta/ });
        const [area, slot] = await Promise.all([work.boundingBox(), grid.boundingBox()]);
        const position = {
          x: Math.min(45, slot!.width / 2),
          y: area!.y - slot!.y + area!.height / 8 + 2,
        };
        if (touch) await grid.tap({ position });
        else await grid.click({ position });
        await expect(dialog).toHaveAccessibleName('11:00');
      }
      await expect(work).toBeVisible();
      await column.scrollIntoViewIfNeeded();
      await shot('00-owner-calendar');
      await selectTime();
      await expect(dialog.getByRole('button', { name: 'Nowa wizyta' })).toBeVisible();
      const reserve = dialog.getByRole('button', { name: 'Zablokuj czas' });
      await expect(reserve).toBeVisible();
      await shot('01-free-time-menu');
      await reserve.click();
      await expect(dialog.getByRole('heading')).toHaveText('Rezerwacja czasu');
      await expect(dialog.getByLabel('Początek · Data')).toHaveValue(day);
      await expect(dialog.getByLabel('Pracownik')).toHaveValue(salon.staffId);
      async function setStartMinute(minute: number) {
        if (touch) {
          const wheel = dialog
            .getByRole('group', { name: 'Początek', exact: true })
            .getByRole('listbox', { name: 'Minuty' });
          const selected = wheel.getByRole('option', { selected: true });
          const start = Number(await selected.textContent());
          for (let next = start + 5; next <= minute; next += 5) {
            const label = String(next).padStart(2, '0');
            await wheel.getByRole('option', { name: label, exact: true }).tap();
            await expect(selected).toHaveText(label);
          }
        } else
          await dialog
            .getByRole('combobox', { name: 'Początek', exact: true })
            .selectOption(String(660 + minute));
      }
      await setStartMinute(15);
      await expect(dialog.getByText('Okres: 1 h', { exact: true })).toBeVisible();
      await dialog.getByLabel('Powód (opcjonalnie)').fill('Przerwa C4');
      await shot('02-reservation-form');
      const save = dialog.getByRole('button', { name: 'Zapisz', exact: true });
      await save.click();
      await expect(block).toBeVisible();
      await expect(grip).toHaveAttribute('aria-valuetext', '12:15');
      await shot('03-reservation-created');
      const halfHour = (await work.boundingBox())!.height / 16;
      const saved = (method: string, path: string) =>
        page.waitForResponse((r) => r.request().method() === method && r.url().includes(path));
      const [resize] = await Promise.all([
        saved('PATCH', '/time-blocks/'),
        drag(page, grip, touch, halfHour),
      ]);
      expect(resize.ok()).toBe(true);
      await expect(grip).toHaveAttribute('aria-valuetext', '12:45');
      await page.reload();
      await expect(grip).toHaveAttribute('aria-valuetext', '12:45');
      await shot('04-reservation-resized');
      if (touch) await block.tap();
      else await block.click();
      await expect(dialog.getByText('Okres: 1 h 30 min', { exact: true })).toBeVisible();
      await setStartMinute(30);
      await expect(dialog.getByText('Okres: 1 h 30 min', { exact: true })).toBeVisible();
      await shot('05-reservation-move');
      await save.click();
      await expect(grip).toHaveAttribute('aria-valuetext', '13:00');
      await page.reload();
      await expect(grip).toHaveAttribute('aria-valuetext', '13:00');
      if (touch) await block.tap();
      else await block.click();
      await expect(dialog.getByText('Okres: 1 h 30 min', { exact: true })).toBeVisible();
      await shot('06-reservation-moved');
      const remove = dialog.getByRole('button', { name: 'Usuń blokadę' });
      await remove.click();
      await expect(dialog.getByRole('alert')).toHaveText('Tej operacji nie można cofnąć.');
      await shot('07-confirm-delete');
      await remove.click();
      await expect(dialog).toBeHidden();
      await expect(block).toHaveCount(0);
      await shot('08-reservation-deleted');
      await selectTime();
      await shot('09-visit-menu');
      await dialog.getByRole('button', { name: 'Nowa wizyta' }).click();
      await expect(dialog.getByLabel('Godzina')).toHaveValue('11:00');
      await expect(dialog.getByLabel('Specjalista')).toHaveValue(salon.staffId);
      await dialog.getByLabel('Usługa').selectOption(salon.serviceId);
      await dialog.getByLabel('Imię i nazwisko').fill('Jan Kalendarz');
      await dialog.getByLabel('Telefon').fill('+48 600 987 654');
      await shot('10-visit-form');
      await dialog.getByRole('button', { name: 'Zapisz wizytę' }).click();
      await expect(visit).toContainText('11:00–12:00');
      await shot('11-visit-created');
      const [extended] = await Promise.all([
        saved('POST', '/reschedule'),
        drag(page, column.getByRole('slider', { name: /Jan Kalendarz/ }), touch, halfHour),
      ]);
      expect(extended.ok()).toBe(true);
      await expect(visit).toContainText('11:00–12:30');
      await shot('12-visit-extended');
      await page.reload();
      await expect(visit).toContainText('11:00–12:30');
      await shot('13-visit-reloaded');
    });
  });
}
