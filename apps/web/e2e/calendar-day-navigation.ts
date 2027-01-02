import { expect, type Page } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { openMonth, openWeek } from './calendar-panel';

export async function stepCalendarDay(page: Page, step: 1 | -1) {
  await openWeek(page);
  const week = page.getByTestId(/^week-\d{4}-\d{2}-\d{2}$/);
  const date = (await week.getAttribute('data-testid'))!.slice(5);
  const target = addDays(date, step);
  const visibleDay = page.getByTestId('day-' + target);
  if (await visibleDay.count()) await visibleDay.click();
  else {
    await openMonth(page);
    const picker = page.getByTestId('calendar-month');
    const day = picker.getByTestId('pick-' + target);
    if (!(await day.count())) {
      const monthButtons = page.getByTestId('calendar-month-header').getByRole('button');
      if (step < 0) await monthButtons.first().click();
      else await monthButtons.nth(1).click();
    }
    await day.click();
  }
  await expect(page.getByTestId('week-' + target)).toBeVisible();
}

/** Pull down from the top of the day in the mobile web preview. */
export async function refreshCalendarDay(page: Page) {
  const scroll = page.getByTestId(/^(day-scroll|day-summary-scroll)$/).filter({ visible: true });
  await scroll.evaluate(async (element) => {
    element.scrollTop = 0;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    for (const [type, y] of [
      ['touchstart', 30],
      ['touchmove', 90],
      ['touchend', 130],
    ] as const) {
      const touch = new Touch({
        identifier: 1,
        target: element,
        clientX: 40,
        clientY: y,
        pageX: 40,
        pageY: y,
      });
      element.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          changedTouches: [touch],
          touches: type === 'touchend' ? [] : [touch],
        }),
      );
    }
  });
}
