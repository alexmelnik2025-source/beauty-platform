import { test, expect, type Locator, type Page } from '@playwright/test';
import { installAuditSession, auditBase } from '../../web/e2e/audit-business';
import { serveApp } from '../../web/e2e/mobile-app';
import { DICTIONARIES } from '../src/i18n';
import { calendarDate, dayTitle } from '../src/day';

async function slide(
  page: Page,
  control: Locator,
  offset: number,
  distance: number,
  touch: boolean,
) {
  await control.scrollIntoViewIfNeeded();
  const box = (await control.boundingBox())!;
  const x = box.x + 10,
    y = box.y + offset;
  if (!touch) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + distance, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const input = await page.context().newCDPSession(page);
  try {
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    // Longer than the calendar's hold threshold. A short swipe scrolls the page.
    await page.waitForTimeout(410);
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + distance }],
    });
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await input.detach();
  }
}

for (const locale of ['pl', 'en'] as const)
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width, () => {
      test.use({ locale, viewport: { width, height: 800 } });
      test('select a range, save a block, resize and recover from a conflict', async ({ page }) => {
        const date = '2026-12-03',
          t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await installAuditSession(page, 'owner');
        await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
        const staff = {
          id: 'staff',
          displayName: 'Anna',
          days: [{ date, intervals: [{ start: '09:00', end: '13:00' }] }],
        };
        const visit = {
          id: 'visit',
          staff,
          service: { id: 's', name: 'Cut' },
          date,
          time: '11:00',
          start: date + 'T11:00:00+01:00',
          end: date + 'T11:30:00+01:00',
          status: 'confirmed',
          version: 3,
        };
        let block:
          | {
              id: string;
              staffId: string;
              start: string;
              end: string;
              version: number;
              date: string;
              reason: string;
            }
          | undefined;
        const writes: unknown[] = [];
        await page.route('**' + auditBase + '/calendar?**', (r) => {
          const url = new URL(r.request().url());
          return r.fulfill({
            json: {
              from: url.searchParams.get('from'),
              to: url.searchParams.get('to'),
              location: { timezone: 'Europe/Warsaw', slotStepMinutes: 10 },
              staff: [staff],
              timeOff: [],
              appointments: [visit],
              blocks: block ? [block] : [],
            },
          });
        });
        await page.route('**' + auditBase + '/time-blocks', async (r) => {
          const body = r.request().postDataJSON();
          writes.push(body);
          block = { ...body, date, id: 'block', version: 1 };
          await r.fulfill({ json: block, status: 201 });
        });
        await page.route('**' + auditBase + '/time-blocks/block', async (r) => {
          const body = r.request().postDataJSON();
          writes.push(body);
          if (writes.length === 3)
            return r.fulfill({ status: 409, json: { error: { code: 'APPOINTMENTS_IN_THE_WAY' } } });
          block = { ...block!, ...body, version: 2 };
          await r.fulfill({ json: block });
        });
        const app = await serveApp('mobile-business');
        try {
          await page.goto(app.url);
          const toggle = button(t.touch.grid);
          await expect(toggle).toBeVisible();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          await toggle.click();
          const free = page.getByTestId('free-09:00');
          await free.click({ position: { x: 10, y: 20 } });
          await expect(button(t.touch.visit)).toBeVisible();
          await expect(button(t.touch.absence)).toBeVisible();
          await button(t.blocks.cancel).click();
          await slide(page, free, 80, -60, width === 320);
          await expect(page.getByText('09:10–09:40', { exact: true })).toBeVisible();
          await button(t.blocks.add).click();
          await button(t.touch.start + ' · 09:10').click();
          await button(t.touch.minutes + ' 20').click();
          await expect(button(t.touch.end + ' · 09:50')).toBeVisible();
          await button(t.blocks.save).click();
          await expect(page.getByText(t.touch.saved, { exact: true })).toBeVisible();
          expect(writes[0]).toMatchObject({
            staffId: 'staff',
            start: date + 'T09:20:00+01:00',
            end: date + 'T09:50:00+01:00',
          });
          const handle = page.getByTestId('resize-block');
          await slide(page, handle, 10, 20, width === 320);
          await expect.poll(() => block?.end).toBe(date + 'T10:00:00+01:00');
          await slide(page, handle, 10, 20, width === 320);
          await expect(page.getByText(t.blocks.inTheWay, { exact: true })).toBeVisible();
          expect(writes[2]).toMatchObject({ version: 2, end: date + 'T10:10:00+01:00' });
          await button(t.visit.close).click();
          await expect(button(t.blocks.title + ' 09:20–10:00')).toBeVisible();
          await button(t.week.open).click();
          await expect(
            page.getByRole('button', { name: new RegExp(dayTitle(date, locale)) }),
          ).toHaveCount(1);
          await button(t.touch.grid + ' · ' + calendarDate(date, locale)).click();
          await slide(page, page.getByTestId('resize-visit'), 10, 20, width === 320);
          await expect(page.getByText(t.touch.durationUnavailable, { exact: true })).toBeVisible();
          expect(writes).toHaveLength(3);
        } finally {
          app.server.close();
        }
      });
    });
  }
