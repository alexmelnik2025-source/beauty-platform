import { expect, type Page } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';

export async function stepCalendarDay(page: Page, step: 1 | -1) {
  const week = page.getByTestId(/^week-\d{4}-\d{2}-\d{2}$/);
  const date = (await week.getAttribute('data-testid'))!.slice(5);
  const target = addDays(date, step);
  const visibleDay = page.getByTestId('day-' + target);
  if (await visibleDay.count()) await visibleDay.click();
  else {
    await page.getByTestId('calendar-date').click();
    const picker = page.getByTestId('calendar-month');
    const day = picker.getByTestId('pick-' + target);
    if (!(await day.count())) {
      const monthButtons = picker.getByRole('button');
      if (step < 0) await monthButtons.first().click();
      else await monthButtons.nth(1).click();
    }
    await day.click();
  }
  await expect(page.getByTestId('week-' + target)).toBeVisible();
}
