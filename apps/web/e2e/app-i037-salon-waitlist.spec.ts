import { expect, test } from '@playwright/test';
import type { MyWaitlist, Availability } from '../../mobile-business/src/api';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'ru' });

for (const [problem, change, message] of [
  ['invalid date', { date: '2026-02-31' }, 'Неверная дата записи'],
  ['missing end time', { windowTo: null }, 'Неверный интервал времени'],
] as const) {
  test(`one ${problem} keeps other clients bookable`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-26T09:00:00Z'));
    await installAuditSession(page, 'staff');
    const date = '2026-12-28';
    const client = {
      id: 'one',
      firstName: 'Оля',
      date,
      serviceId: 'cut',
      serviceName: 'Стрижка',
      status: 'waiting',
      createdAt: '2026-12-24T10:00:00Z',
      anyStaff: false,
      phone: null,
      email: null,
      needsPhone: false,
      windowFrom: '12:00',
      windowTo: '16:00',
    } satisfies MyWaitlist['items'][number];
    let repaired = false;
    await page.route(`**${auditBase}/waitlist/mine`, (route) =>
      route.fulfill({
        json: {
          items: [
            repaired ? client : { ...client, ...change },
            { ...client, id: 'two', firstName: 'Марек' },
          ],
        } satisfies MyWaitlist,
      }),
    );
    await page.route(`**${auditBase}/availability?*`, (route) =>
      route.fulfill({
        json: {
          timezone: 'Europe/Warsaw',
          serviceId: 'cut',
          durationMinutes: 45,
          slots: [
            {
              date,
              time: '13:15',
              start: date + 'T12:15:00Z',
              staffIds: ['staff'],
              discountPercent: null,
            },
          ],
        } satisfies Availability,
      }),
    );
    await page.goto(preview());
    await page.getByRole('tab', { name: 'Ещё', exact: true }).click();
    await page.getByRole('button', { name: /^Ждут места ко мне/ }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const pick = button('Выбрать время: Марек');
    await expect(pick).toBeVisible();
    const label = pick.getByText('Выбрать время');
    const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(normal * 2, 1);
    await expectAuditTextFits(pick);
    await expect(page.getByText('Оля', { exact: true })).toBeVisible();
    const error = page.getByText(message, { exact: true });
    await expectAuditTextFits(error);
    const blocked = button('Выбрать время: Оля');
    await expect(blocked).toHaveCount(0);
    await pick.click();
    await expectAuditTextFits(button('13:15'));
    repaired = true;
    await button('Попробовать снова').click();
    await expect(blocked).toBeEnabled();
    await expect(error).toHaveCount(0);
  });
}
