import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openDetails } from './new-visit';

const url = useAuditPreview();
const base = '**' + auditBase;
const date = '2027-01-15';
const start = date + 'T10:00:00Z';
const staff = { id: 'anna', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  durationMinutes: 30,
  priceGrosze: 9000,
  staffIds: ['anna'],
  sortOrder: 0,
};
const customer = { id: 'ewa', name: 'Ewa Nowak', phone: null };

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale });
    test('retries stalled slots and opens the saved visit after a lost response', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const n = t.newVisit;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await page.clock.install({ time: new Date(date + 'T08:00:00Z') });
      await installAuditSession(page, 'owner', { bookOutsideHours: false });
      await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
      await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
      await page.route('**/v1/organizations/org/customers?*', (r) =>
        r.fulfill({ json: [customer] }),
      );
      let reads = 0;
      await page.route(base + '/availability?*', (r) => {
        if (++reads === 1) return;
        return r.fulfill({
          json: {
            durationMinutes: 30,
            slots: [{ date, time: '11:00', start, staffIds: ['anna'] }],
          },
        });
      });
      await page.goto(url());
      await button(t.day.actions).click();
      await button(n.title).click();
      await button(/^Strzyżenie/).click();
      await expect.poll(() => reads).toBe(1);
      await page.clock.fastForward(16000);
      const banner = page.getByTestId('offline-banner');
      await expect(banner).toContainText(t.offline.title);
      await button(t.offline.retry).click();
      await button('11:00').click();
      await expect(banner).toHaveCount(0);
      expect(reads).toBe(2);
      await page.getByRole('textbox', { name: n.search }).fill('Ewa');
      await button(customer.name).click();
      await openDetails(page, n);
      const note = page.getByRole('textbox', { name: n.note });
      await note.fill('DS');
      const visits: unknown[] = [];
      await page.route(base + '/appointments', (r) => {
        const body = r.request().postDataJSON();
        visits.push({
          id: 'saved',
          date,
          start: body.start,
          note: body.note,
          customer: { ...customer, id: body.customerId },
          service,
          staff,
          source: 'manual',
          status: 'confirmed',
          paymentMethod: null,
          paidAt: null,
        });
        return r.abort('connectionreset');
      });
      await page.route(base + '/calendar?*', (r) =>
        r.fulfill({ json: { staff: [], appointments: visits, timeOff: [] } }),
      );
      const save = button(new RegExp('^' + n.save));
      await save.click();
      await expect(banner).toContainText(t.offline.title);
      await expect(note).toHaveValue('DS');
      await Promise.all([page.waitForRequest(base + '/appointments/saved'), save.click()]);
      expect(visits).toEqual([expect.objectContaining({ start, note: 'DS', customer })]);
    });
  });
}
