import type { Page } from '@playwright/test';

/** «Отчёты» of the salon app: «Период» → a tap on one of the dates opens the calendar. */
export async function openReportCalendar(page: Page, side: 'from' | 'to' = 'from') {
  const date = page.getByTestId('report-' + side).first();
  if (!(await date.isVisible())) await page.getByTestId('report-tab-custom').click();
  await date.click();
  return page.getByTestId('report-period');
}

/** A ready-made period at the bottom of the calendar. */
export async function chooseReportPreset(page: Page, preset: 'lastMonth' | 'last30') {
  const sheet = await openReportCalendar(page);
  await sheet.getByTestId('report-pill-' + preset).click();
}

/** Shows the month of this day, through the year and its twelve months. */
export async function showReportMonth(page: Page, date: string) {
  const [year, month] = date.split('-').map(Number) as [number, number];
  // ‹, the name of the month, ›.
  await page.getByTestId('report-calendar').getByRole('button').nth(1).click();
  const months = page.getByTestId('report-months');
  const buttons = months.getByRole('button');
  const shown = Number(await months.getByText(/^\d{4}$/).textContent());
  for (let i = shown; i > year; i--) await buttons.nth(0).click();
  for (let i = shown; i < year; i++) await buttons.nth(1).click();
  await buttons.nth(1 + month).click();
}

export async function pickReportDays(page: Page, from: string, to: string) {
  for (const date of [from, to]) {
    await showReportMonth(page, date);
    await page.getByTestId('pick-' + date).click();
  }
}

/** The whole way: both days in the calendar and «Показать отчёт». */
export async function chooseReportRange(page: Page, from: string, to: string, show: string) {
  const sheet = await openReportCalendar(page);
  await pickReportDays(page, from, to);
  await sheet.getByRole('button', { name: show, exact: true }).click();
}

export async function chooseReportYear(page: Page, year: number) {
  await page.getByTestId('report-tab-year').click();
  await page
    .getByTestId('report-years')
    .getByRole('button', { name: new RegExp('^' + year + ', ') })
    .click();
}
