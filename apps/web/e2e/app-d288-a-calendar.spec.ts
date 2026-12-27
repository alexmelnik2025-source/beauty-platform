import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';

const url = useAuditPreview();
test.use({
  locale: 'pl-PL',
  hasTouch: true,
  isMobile: true,
  viewport: { width: 320, height: 800 },
});

test('a second finger outside a held slot cancels selection and restores scrolling', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const date = '2026-12-03';
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  const staff = [
    {
      id: 's',
      active: true,
      displayName: 'Anna',
      days: [{ date, intervals: [{ start: '09:00', end: '12:00' }] }],
    },
  ];
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route('**' + auditBase + '/calendar?**', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff,
        appointments: [],
        blocks: [],
        timeOff: [],
      },
    }),
  );
  await page.goto(url());
  const slot = page.getByTestId('free-09:00');
  await slot.scrollIntoViewIfNeeded();
  const box = (await slot.boundingBox())!;
  const input = await page.context().newCDPSession(page);
  const finger = { x: box.x + 20, y: box.y + 20, id: 1 };
  const hold = async () => {
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await expect(page.getByTestId('day-scroll')).toHaveCSS('overflow-y', 'hidden');
  };
  const release = () =>
    input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const add = page.getByRole('button', { name: pl.touch.visit, exact: true });
  await hold();
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [finger, { x: 5, y: 5, id: 2 }],
  });
  await expect(page.getByTestId('day-scroll')).not.toHaveCSS('overflow-y', 'hidden');
  await release();
  await expect(add).toHaveCount(0);
  await hold();
  await release();
  await expect(add).toBeVisible();
});
