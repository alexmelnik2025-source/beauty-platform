import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { checkedJson } from './mock-response';
import { salonVisit, visitCalendar } from './visit-fixture';
import { settleName } from './visit-checkout';

const url = useAuditPreview();

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test('a visit reassigned since the calendar loaded does not offer checkout to the former specialist', async ({
  page,
}) => {
  const date = '2026-12-15';
  await page.clock.setFixedTime(new Date(date + 'T11:40:00Z'));
  await installAuditSession(page, 'staff');
  const visit = salonVisit(date);
  await page.route('**' + auditBase + '/calendar?*', (r) =>
    r.fulfill({
      json: visitCalendar(visit),
    }),
  );
  await page.route('**' + auditBase + '/appointments/visit', (r) =>
    r.fulfill({
      json: checkedJson('AppointmentDetail', {
        ...visit,
        history: [],
        version: 3,
        status: 'completed',
        staff: { id: 'other', displayName: 'Marta' },
      }),
    }),
  );
  await page.goto(url());
  await page
    .getByRole('button', { name: /Ewa Testowa/ })
    .first()
    .press('Enter');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(page.getByText(pl.visit.status.completed, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: settleName() })).toHaveCount(0);
});
