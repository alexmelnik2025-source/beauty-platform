import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

/**
 * Owner 26.12.2026: the birthday sheet of "Wiadomości do klientów" has "Kiedy wysłać" —
 * 7 days before the birthday or on it — and the example with its dates.
 * BIRTHDAY_SHOTS=<folder> saves the screenshot shown to the owner (Russian, 390 px).
 */
const url = useAuditPreview();
const m = pl.messages;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const early = (percent: number, days: string, date: string) =>
  `Zbliżają się Twoje urodziny! Dajemy ${percent}% rabatu na wizytę. Ważność: ${days} od dnia urodzin — do ${date}.`;
const note = (sent: string) => `Przykład: urodziny 10 stycznia — kod przyjdzie ${sent}.`;

/** The salon as the messages screen reads it, with the birthday gift already switched on. */
const sending = {
  id: 'loc',
  organizationId: 'org',
  name: 'Studio DR',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 0,
  rebookReminderText: null,
  birthdayEnabled: true,
  birthdayDiscountPercent: 10,
  birthdayValidityDays: 30,
  birthdaySendDaysBefore: null as number | null,
  version: 4,
};

async function noSideScroll(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
}

for (const width of [320, 390]) {
  test.describe(`${width}px · 130%`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });

    test('a salon switching the gift on is offered "7 days before"; the example follows the choice', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const writes: unknown[] = [];
      await page.route('**' + auditBase, async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        writes.push(route.request().postDataJSON());
        await route.fulfill({
          json: {
            ...sending,
            birthdayDiscountPercent: 15,
            birthdayValidityDays: 14,
            birthdaySendDaysBefore: 7,
            version: 2,
          },
        });
      });
      await page.goto(url());
      await openBusinessMenu(page, m.open);
      const heading = page.getByRole('heading', { name: m.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(original * 1.3, 1);

      await page.getByRole('switch', { name: m.birthday }).click();
      const when = page.getByRole('group', { name: m.birthdaySendDaysBefore, exact: true });
      const before = when.getByRole('button', { name: m.birthdaySendBefore, exact: true });
      const onDay = when.getByRole('button', { name: m.birthdaySendOnDay, exact: true });
      await expect(when.getByRole('button')).toHaveCount(2);
      await expect(before).toHaveAttribute('aria-pressed', 'true');
      await expect(onDay).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByText(m.birthdaySendDaysBefore, { exact: true })).toBeVisible();
      await expect(page.getByText(m.previewMessage, { exact: true })).toBeVisible();
      await expect(page.getByText(early(10, '30 dni', '8 lutego'), { exact: true })).toBeVisible();
      await expect(page.getByText(note('3 stycznia'), { exact: true })).toBeVisible();

      await button(page, '15%').click();
      await button(page, '14').click();
      const message = page.getByText(early(15, '14 dni', '23 stycznia'), { exact: true });
      await expect(message).toBeVisible();
      for (const part of [before, onDay, message, page.getByText(note('3 stycznia'))]) {
        await part.scrollIntoViewIfNeeded();
        await expectAuditTextFits(part);
      }
      for (const chip of [before, onDay]) {
        const box = (await chip.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await noSideScroll(page, width);

      // On the birthday: the greeting of the day, and the code comes that day.
      await onDay.click();
      await expect(onDay).toHaveAttribute('aria-pressed', 'true');
      await expect(before).toHaveAttribute('aria-pressed', 'false');
      await expect(
        page.getByText('Wszystkiego najlepszego! Dajemy 15% rabatu na wizytę. Ważność: 14 dni.', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText(note('10 stycznia'), { exact: true })).toBeVisible();
      await expect(message).toHaveCount(0);
      // A number of days that cannot be saved has no example dates.
      await button(page, m.other).last().click();
      await page.getByRole('textbox', { name: m.birthdayValidityDays }).fill('0');
      await expect(page.getByText(/^Przykład:/)).toHaveCount(0);
      await button(page, '14').click();

      await before.click();
      await expect(message).toBeVisible();
      await button(page, m.save).click();
      await expect(page.getByRole('status')).toHaveText(m.saved);
      expect(writes).toEqual([
        {
          version: 1,
          birthdayEnabled: true,
          birthdayDiscountPercent: 15,
          birthdayValidityDays: 14,
          birthdaySendDaysBefore: 7,
        },
      ]);
      const row = button(page, m.birthday + ' — 15% · 14 dni');
      await expect(row).toBeVisible();
      await expect(page.getByRole('switch', { name: m.birthday })).toBeChecked();
      await row.click();
      await expect(before).toHaveAttribute('aria-pressed', 'true');
      await expect(message).toBeVisible();
      await noSideScroll(page, width);
    });

    test('a salon that already sends the gift keeps "on the birthday" until it chooses', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const writes: unknown[] = [];
      await page.route('**' + auditBase, async (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: sending });
        if (route.request().method() !== 'PATCH') return route.fallback();
        writes.push(route.request().postDataJSON());
        await route.fulfill({ json: { ...sending, birthdaySendDaysBefore: 7, version: 5 } });
      });
      await page.goto(url());
      await openBusinessMenu(page, m.open);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await button(page, m.birthday + ' — 10% · 30 dni').click();
      const when = page.getByRole('group', { name: m.birthdaySendDaysBefore, exact: true });
      const before = when.getByRole('button', { name: m.birthdaySendBefore, exact: true });
      const onDay = when.getByRole('button', { name: m.birthdaySendOnDay, exact: true });
      await expect(onDay).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText(note('10 stycznia'), { exact: true })).toBeVisible();
      // Saving without a choice changes nothing.
      await button(page, m.save).click();
      await expect(page.getByRole('status')).toHaveText(m.nothing);
      expect(writes).toEqual([]);

      await button(page, m.birthday + ' — 10% · 30 dni').click();
      await before.click();
      await expect(page.getByText(early(10, '30 dni', '8 lutego'), { exact: true })).toBeVisible();
      await expect(page.getByText(note('3 stycznia'), { exact: true })).toBeVisible();
      await button(page, m.save).click();
      await expect(page.getByRole('status')).toHaveText(m.saved);
      expect(writes).toEqual([{ version: 4, birthdaySendDaysBefore: 7 }]);
      await button(page, m.birthday + ' — 10% · 30 dni').click();
      await expect(before).toHaveAttribute('aria-pressed', 'true');
      await noSideScroll(page, width);
    });
  });
}

test.describe('320px · 200%', () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

  test('the choice and the example stay readable with very large text', async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.goto(url());
    await openBusinessMenu(page, m.open);
    const heading = page.getByRole('heading', { name: m.title, exact: true });
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await fontSize()).toBeCloseTo(original * 2, 1);
    await page.getByRole('switch', { name: m.birthday }).click();
    const when = page.getByRole('group', { name: m.birthdaySendDaysBefore, exact: true });
    for (const name of [m.birthdaySendBefore, m.birthdaySendOnDay]) {
      const chip = when.getByRole('button', { name, exact: true });
      await chip.scrollIntoViewIfNeeded();
      await expect(chip).toBeInViewport({ ratio: 1 });
      await expectAuditTextFits(chip);
    }
    for (const text of [early(10, '30 dni', '8 lutego'), note('3 stycznia')]) {
      const line = page.getByText(text, { exact: true });
      await line.scrollIntoViewIfNeeded();
      await expectAuditTextFits(line);
    }
    const save = button(page, m.save);
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([
      320, 320,
    ]);
  });
});

const shots = process.env.BIRTHDAY_SHOTS;
if (shots) {
  test.describe('screenshot', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      locale: 'ru-RU',
    });

    test('the birthday sheet with "when to send"', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.goto(url());
      await page.getByRole('tab', { name: ru.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: ru.messages.open, exact: true }).click();
      await page.getByRole('switch', { name: ru.messages.birthday }).click();
      await button(page, '15%').click();
      await button(page, '14').click();
      await expect(button(page, ru.messages.birthdaySendBefore)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.getByText(/до 23 января/)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${shots}/dr-salon-sheet.png` });
    });
  });
}
