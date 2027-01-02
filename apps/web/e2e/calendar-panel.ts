import type { Page } from '@playwright/test';

/** The week, the hours and "Obłożenie" open from the date in the calendar of the salon app. */
export async function openWeek(page: Page) {
  const date = page.getByTestId('calendar-date');
  await date.waitFor();
  if ((await date.getAttribute('aria-expanded')) !== 'true') await date.click();
}

export async function openMonth(page: Page) {
  await openWeek(page);
  await page.getByTestId('calendar-month-open').click();
}
