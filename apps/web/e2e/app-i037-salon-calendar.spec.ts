import { expect, test } from '@playwright/test';
import type { Calendar } from '../../mobile-business/src/api';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'ru' });

test('a malformed service name keeps the other visit accessible', async ({ page }) => {
  const date = '2026-12-28';
  await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
  await installAuditSession(page, 'staff');
  const visits = ['Оля', 'Марек'].map((name, index) => {
    const start = date + 'T' + (11 + index) + ':00:00Z';
    const end = date + 'T' + (12 + index) + ':00:00Z';
    return {
      id: 'visit-' + index,
      locationId: 'loc',
      status: 'confirmed',
      source: 'manual',
      start,
      end,
      blockedUntil: end,
      date,
      time: 12 + index + ':00',
      staff: { id: 'staff', displayName: 'Anna' },
      service: { id: 'cut-' + index, name: 'Стрижка' },
      customer: { id: 'customer-' + index, name, phone: null, email: null, birthdayToday: false },
      priceGrosze: 8000,
      discountGrosze: 0,
      coupons: [],
      tierDiscount: null,
      staffChosenByClient: false,
      firstVisit: false,
      durationMinutes: 60,
      bufferMinutes: 0,
      note: null,
      wishes: { mood: null, drink: null, note: null },
      holdExpiresAt: null,
      awaitingApproval: false,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      paidAt: null,
      paymentMethod: null,
      tipGrosze: 0,
      version: 1,
      createdAt: '2026-12-24T11:00:00Z',
    } satisfies Calendar['appointments'][number];
  });
  const calendar = {
    from: date,
    to: date,
    location: {
      id: 'loc',
      name: 'Studio DR',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      slotStepMinutes: 15,
    },
    staff: [],
    timeOff: [],
    appointments: visits,
    blocks: [],
  } satisfies Calendar;
  // Keep the entire response shape and corrupt just one display field.
  Object.assign(visits[0]!.service, { name: null });
  await page.route(`**${auditBase}/calendar?*`, (route) => route.fulfill({ json: calendar }));
  await page.goto(preview());
  const other = page.getByRole('button', { name: /Марек/ });
  await expect(other).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(other);
  await expectAuditTextFits(
    page.getByRole('button', { name: /Оля/ }).getByText('Нет названия услуги'),
  );
  await expect(other).toBeEnabled();
});
