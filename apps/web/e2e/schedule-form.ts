import { expect, type Locator, type Page } from '@playwright/test';
import type { Dictionary } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';

type Words = Pick<Dictionary, 'schedule' | 'touch' | 'day'>;

/** One day (or "Przerwa", "Godziny wolnego" …) of the schedule: its times, breaks and error. */
export const hoursRow = (page: Page, label: string): Locator =>
  page.getByRole('group', { name: label, exact: true });

/** The buttons of the row that show the hours, e.g. "wtorek: Od 09:00". */
export async function expectHours(
  page: Page,
  label: string,
  start: string,
  end: string,
  t: Words = pl,
): Promise<void> {
  for (const name of [`${t.schedule.timeFrom} ${start}`, `${t.schedule.timeTo} ${end}`])
    await expect(
      page.getByRole('button', { name: `${label}: ${name}`, exact: true }),
    ).toBeVisible();
}

/** Picks the hours on the wheels; a day off is switched on first. */
export async function setHours(
  page: Page,
  label: string,
  start: string,
  end: string,
  t: Words = pl,
): Promise<void> {
  const row = hoursRow(page, label);
  await expect(row).toBeVisible();
  const works = row.getByRole('switch');
  if ((await works.count()) > 0) await works.setChecked(true);
  for (const [name, value] of [
    [t.schedule.timeFrom, start],
    [t.schedule.timeTo, end],
  ] as const) {
    const time = row.getByRole('button', { name: new RegExp(`: ${name} \\d\\d:\\d\\d$`) });
    await time.click();
    const [hour, minute] = value.split(':').map(Number);
    for (const [wheel, number] of [
      [t.touch.hours, hour],
      [t.touch.minutes, minute],
    ])
      await row.getByRole('button', { name: `${wheel} ${number}`, exact: true }).click();
    await expect(time).toHaveAccessibleName(`${label}: ${name} ${value}`);
    await time.click();
    await expect(time).toHaveAttribute('aria-expanded', 'false');
  }
}

/** "+ Przerwa" for every working day, or for the one date on screen. */
export async function addBreak(page: Page, start: string, end: string, t: Words = pl) {
  await page.getByRole('button', { name: t.schedule.breakAdd, exact: true }).click();
  await setHours(page, t.schedule.break, start, end, t);
  await page.getByRole('button', { name: t.schedule.breakSave, exact: true }).click();
}

/** Picks a day in the month of "Wolne lub urlop"; the calendar opens on the current month. */
export async function pickDay(page: Page, date: string, t: Words = pl): Promise<void> {
  await expect(page.getByTestId('month-calendar')).toBeVisible();
  const day = page.getByTestId('pick-' + date);
  if ((await day.count()) === 0)
    await page.getByRole('button', { name: t.day.nextMonth, exact: true }).click();
  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
}

/** The last day of the month on screen: never in the past. */
export async function pickLastDay(page: Page): Promise<void> {
  await page.locator('[data-testid^="pick-"]').last().click();
}

/** The button that saves the picked days: "Zapisz: 11–15 stycznia". */
export const saveDates = (page: Page, t: Words = pl): Locator =>
  page.getByRole('button', { name: new RegExp('^' + t.schedule.saveDates.split('{')[0]!) });
