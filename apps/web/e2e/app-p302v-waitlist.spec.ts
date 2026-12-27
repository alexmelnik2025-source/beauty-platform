import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'ru' });

test('a pending booking keeps its card open until the server answers', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T09:00:00Z'));
  await installAuditSession(page, 'staff');
  const date = '2026-12-28';
  const items = ['Марек', 'Оля'].map((firstName, id) => ({
    id: String(id),
    firstName,
    date,
    serviceId: 'cut',
    serviceName: 'Стрижка',
    status: 'waiting',
    createdAt: '2026-12-24T10:00:00Z',
    anyStaff: false,
    needsPhone: false,
  }));
  await page.route(`**${auditBase}/waitlist/mine`, (route) => route.fulfill({ json: { items } }));
  await page.route(`**${auditBase}/availability?*`, (route) =>
    route.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        durationMinutes: 45,
        slots: [{ date, time: '13:15', start: date + 'T12:15:00Z', staffIds: ['staff'] }],
      },
    }),
  );
  const pending = page.waitForEvent(
    'request',
    (req) => req.url().endsWith('/appointments') && req.method() === 'POST',
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${auditBase}/appointments`, async (route) => {
    await gate;
    items.shift();
    await route.fulfill({ json: { id: 'visit' } });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: 'Ещё', exact: true }).click();
  await page.getByRole('button', { name: /^Ждут места ко мне/ }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const pick = button('Выбрать время: Марек');
  await expect(pick).toBeVisible();
  const size = () =>
    pick.getByText('Выбрать время').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(pick);
  await pick.click();
  const slot = button('13:15');
  await expectAuditTextFits(slot);
  const box = await slot.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await slot.click();
  const book = button('Записать на 13:15');
  await expectAuditTextFits(book);
  await book.click();
  await pending;
  const other = button('Выбрать время: Оля');
  try {
    // A native click skips disabled buttons without waiting for the request to finish.
    await other.evaluate((el: HTMLElement) => el.click());
    await expect(other).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByText('Марек', { exact: true })).toHaveCount(0);
  await expect(other).toBeEnabled();
});
