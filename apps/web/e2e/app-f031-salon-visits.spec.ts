import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { checkedJson } from './mock-response';
import { salonVisit, visitCalendar } from './visit-fixture';

const url = useAuditPreview();
const v = pl.visit;
const date = '2026-12-15';
const path = '**' + auditBase + '/appointments/visit';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function open(page: Page, started = false) {
  await page.clock.setFixedTime(new Date(date + (started ? 'T11:10:00Z' : 'T08:00:00Z')));
  await installAuditSession(page, 'owner');
  const current = { ...salonVisit(date), priceGrosze: 8000 };
  await page.route('**' + auditBase + '/calendar?*', (r) =>
    r.fulfill({
      json: visitCalendar(current),
    }),
  );
  await page.route(path, (r) =>
    r.fulfill({ json: checkedJson('AppointmentDetail', { ...current, history: [] }) }),
  );
  await page.goto(url());
  await page
    .getByRole('button', { name: /Ewa Testowa/ })
    .first()
    .click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  return current;
}

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true });
    for (const action of ['cancel', 'reschedule', 'status']) {
      test(
        action + ' requires a fresh decision after a colleague moves the visit',
        async ({ page }) => {
          const current = await open(page, action === 'status');
          const requests: unknown[] = [];
          await page.route(path + '/' + action, (r) => {
            requests.push(r.request().postDataJSON());
            Object.assign(current, {
              version: 2,
              time: '15:00',
              start: date + 'T14:00:00Z',
              end: date + 'T14:30:00Z',
              blockedUntil: date + 'T14:30:00Z',
            });
            return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          });
          if (action === 'status') {
            await button(page, v.markNoShow).click();
            await expect(page.getByText(v.conflict)).toBeVisible();
            await expect(button(page, v.markNoShow)).toHaveCount(0);
          } else if (action === 'cancel') {
            const cancel = button(page, v.cancel);
            await expectAuditTextFits(cancel);
            await cancel.click();
            const reason = page.getByRole('textbox', { name: v.reason });
            await reason.fill('Na prośbę klienta');
            await cancel.click();
            await button(page, v.no).click();
            await cancel.click();
            await expectAuditTextFits(button(page, v.cancelYes));
            await button(page, v.cancelYes).click();
            await expect(page.getByText(v.conflict)).toBeVisible();
            await expect(reason).toHaveValue('Na prośbę klienta');
            await expect(button(page, v.cancelYes)).toHaveCount(0);
            await button(page, v.close).click();
          } else {
            await page.route('**/availability?*', (r) =>
              r.fulfill({
                json: checkedJson('Availability', {
                  timezone: 'Europe/Warsaw',
                  serviceId: current.service.id,
                  durationMinutes: current.durationMinutes,
                  slots:
                    current.version === 1
                      ? [
                          {
                            date,
                            time: '15:00',
                            start: date + 'T14:00:00Z',
                            staffIds: ['staff'],
                            discountPercent: null,
                          },
                        ]
                      : [],
                }),
              }),
            );
            await expectAuditTextFits(button(page, v.move));
            await button(page, v.move).click();
            await button(page, '15:00').click();
            await button(page, v.no).click();
            await button(page, '15:00').click();
            await button(page, v.yes).click();
            await expect(page.getByText(v.conflict)).toBeVisible();
            await expect(page.getByText(v.noTimes)).toBeVisible();
            await expect(button(page, v.yes)).toHaveCount(0);
            await button(page, v.close).click();
          }
          expect(requests).toHaveLength(1);
          await button(page, v.back).click();
          await expect(
            page.getByRole('button', { name: /Ewa Testowa/ }).first(),
          ).toHaveAccessibleName(/15:00/);
        },
      );
    }
    test('no-show can be retried after disconnection', async ({ page }) => {
      const current = await open(page, true);
      const requests: unknown[] = [];
      await page.route(path + '/status', (r) => {
        requests.push(r.request().postDataJSON());
        if (requests.length === 1) return r.abort();
        Object.assign(current, { status: 'no_show', version: 2 });
        return r.fulfill({ json: checkedJson('AppointmentDetail', { ...current, history: [] }) });
      });
      const missed = button(page, v.markNoShow);
      await expectAuditTextFits(missed);
      await missed.click();
      await expect(page.getByTestId('offline-banner')).toBeVisible();
      await missed.click();
      await expect(page.getByText(v.status.no_show, { exact: true }).first()).toBeVisible();
      await expect(missed).toHaveCount(0);
      expect(requests).toEqual(Array(2).fill({ version: 1, status: 'no_show' }));
    });
  });
}
