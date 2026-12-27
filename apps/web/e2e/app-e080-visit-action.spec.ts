import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';

const url = useAuditPreview();

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test('a visit reassigned since the calendar loaded does not offer checkout to the former specialist', async ({
  page,
}) => {
  const date = '2026-12-15';
  await page.clock.setFixedTime(new Date(date + 'T11:40:00Z'));
  await installAuditSession(page, 'staff');
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa Testowa' },
    durationMinutes: 30,
    status: 'confirmed',
    priceGrosze: null,
    discountGrosze: null,
    paidAt: null,
    tipGrosze: 0,
  };
  await page.route('**' + auditBase + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route('**' + auditBase + '/appointments/visit', (r) =>
    r.fulfill({
      json: {
        ...visit,
        version: 3,
        status: 'completed',
        staff: { id: 'other', displayName: 'Marta' },
      },
    }),
  );
  await page.goto(url());
  await page
    .getByRole('button', { name: /Ewa Testowa/ })
    .first()
    .press('Enter');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(page.getByText(pl.visit.status.completed, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: pl.checkout.settle, exact: true })).toHaveCount(0);
});
