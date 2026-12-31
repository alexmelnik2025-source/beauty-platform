import { expect, test } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-business/src/i18n';
import type { AppointmentDetail, Calendar } from '../../mobile-business/src/api';
import type { Notice } from '../../mobile-business/src/notifications';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';

const preview = useAuditPreview();
for (const locale of LOCALES) {
  test.describe('I043 ' + locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 320, height: 844 } });
    test('calendar and visit use the same translated wishes at 200%', async ({ page }) => {
      const t = DICTIONARIES[locale].visit;
      const date = '2026-12-31';
      await page.clock.setFixedTime(new Date(date + 'T09:30:00+01:00'));
      await installAuditSession(page, 'owner');
      const staff = { id: 'staff', displayName: 'Anna' };
      const end = date + 'T12:00:00+01:00';
      const appointment: Calendar['appointments'][number] = {
        id: 'visit',
        locationId: 'loc',
        status: 'confirmed',
        source: 'online',
        date,
        time: '10:00',
        start: date + 'T10:00:00+01:00',
        end,
        blockedUntil: end,
        staff,
        service: { id: 's', name: 'Test' },
        customer: { id: 'client', name: 'I043', phone: null, email: null, birthdayToday: false },
        priceGrosze: 8000,
        discountGrosze: 0,
        coupons: [],
        tierDiscount: null,
        staffChosenByClient: true,
        firstVisit: false,
        durationMinutes: 120,
        bufferMinutes: 0,
        note: null,
        wishes: { mood: 'quiet', drink: 'water', note: null },
        holdExpiresAt: null,
        awaitingApproval: false,
        cancelledAt: null,
        cancelledBy: null,
        cancelReason: null,
        paidAt: null,
        paymentMethod: null,
        tipGrosze: 0,
        version: 1,
        createdAt: date + 'T08:30:00Z',
      };
      const calendar: Calendar = {
        location: {
          id: 'loc',
          name: 'Studio DR',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: 15,
        },
        from: date,
        to: date,
        staff: [{ ...staff, days: [{ date, intervals: [{ start: '09:00', end: '14:00' }] }] }],
        timeOff: [],
        blocks: [],
        appointments: [appointment],
      };
      await page.route('**' + auditBase + '/calendar?**', (r) => r.fulfill({ json: calendar }));
      await page.route('**' + auditBase + '/appointments/visit', (r) =>
        r.fulfill({ json: { ...appointment, history: [] } satisfies AppointmentDetail }),
      );
      await page.goto(preview());
      const block = page.getByTestId('calendar-visit-visit');
      await expect(block).toBeVisible();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await expect(block).toContainText(t.drink.water);
      await block.click();
      await expectAuditTextFits(page.getByText('💧 ' + t.drink.water, { exact: true }));
      await expectAuditTextFits(page.getByText('🤫 ' + t.mood.quiet, { exact: true }));
    });
    test('owner reads a translated sync failure at 200%', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'owner');
      const notice: Notice = {
        id: 'sync',
        organizationId: 'org',
        appointmentId: null,
        type: 'shop.sync_failed',
        read: true,
        createdAt: '2026-12-31T08:30:00Z',
        data: {
          locationId: 'loc',
          date: '2026-12-31',
          time: '09:30',
          failures: 2,
          errorCode: 'BASE_UNREACHABLE',
        },
      };
      await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: [notice] }));
      await page.goto(preview());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: t.notifications.open, exact: true }).click();
      const list = page.getByRole('list', { name: t.notifications.title });
      const row = list.getByRole('button').filter({ hasText: t.notifications.alerts.syncFailed });
      const title = row.getByText(t.notifications.alerts.syncFailed, { exact: true });
      const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(before * 2, 1);
      const body =
        fill(t.notifications.alerts.failures, { n: '2' }) + ' · ' + t.shop.base.errors.unreachable;
      await expect(row).not.toContainText('BASE_UNREACHABLE');
      await expect(row).toContainText(body);
      expect(await row.getAttribute('aria-label')).toContain(body);
      await expectAuditTextFits(row);
    });
  });
}
