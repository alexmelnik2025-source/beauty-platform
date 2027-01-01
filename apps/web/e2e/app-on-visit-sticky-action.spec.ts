import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { openDetails } from './new-visit';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(`Polish visit actions at ${width}px`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('saves the booking, marks arrival and takes payment from the footer', async ({ page }) => {
      const date = '2026-12-08';
      const start = date + 'T10:00:00Z';
      await page.clock.install({ time: new Date(date + 'T09:59:00Z') });
      await installAuditSession(page, 'owner');
      const base = '**' + auditBase;
      const service = {
        id: 'cut',
        name: 'Strzyżenie',
        active: true,
        durationMinutes: 30,
        priceGrosze: 12000,
        staffIds: ['anna'],
      };
      const staff = { id: 'anna', displayName: 'Anna', active: true, serviceIds: ['cut'] };
      const customer = { id: 'ewa', name: 'Ewa' };
      const visit = {
        id: 'on',
        date,
        time: '11:00',
        start,
        end: date + 'T10:30:00Z',
        service,
        staff,
        customer,
        durationMinutes: 30,
        priceGrosze: 12000,
        status: 'confirmed',
        paidAt: null as string | null,
        version: 1,
        tipGrosze: 0,
      };
      await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
      await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
      await page.route(base + '/availability?*', (r) =>
        r.fulfill({
          json: {
            timezone: 'Europe/Warsaw',
            durationMinutes: 30,
            slots: [{ date, time: '11:00', start, staffIds: ['anna'] }],
          },
        }),
      );
      await page.route('**/organizations/org/customers?*', (r) => r.fulfill({ json: [customer] }));
      await page.route(base + '/appointments', (r) => {
        expect(r.request().postDataJSON()).toEqual({
          start,
          serviceId: service.id,
          staffId: staff.id,
          customerId: customer.id,
        });
        return r.fulfill({ status: 201, json: visit });
      });
      const path = base + '/appointments/on';
      await page.route(path, (r) => r.fulfill({ json: visit }));
      await page.route(path + '/status', (r) => {
        expect(r.request().postDataJSON()).toEqual({ status: 'completed', version: 1 });
        Object.assign(visit, { status: 'completed', version: 2 });
        return r.fulfill({ json: visit });
      });
      await page.route(path + '/payment', (r) => {
        expect(r.request().postDataJSON()).toEqual({ paid: true, version: 2, method: 'transfer' });
        Object.assign(visit, { paidAt: start, version: 3, paymentMethod: 'transfer' });
        return r.fulfill({ json: visit });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.goto(preview());
      await button(pl.day.actions).click();
      await button(pl.newVisit.title).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await page.getByRole('button', { name: /^Strzyżenie ·/ }).click();
      const save = button('Zapisz wizytę · 120 zł');
      await expect(save).toBeInViewport({ ratio: 1 });
      const top = (await save.boundingBox())!.y;
      await button('11:00').click();
      await page.getByLabel(pl.newVisit.search, { exact: true }).fill('Ewa');
      await button('Ewa').click();
      await openDetails(page, pl.newVisit);
      await page.getByLabel(pl.newVisit.note, { exact: true }).scrollIntoViewIfNeeded();
      expect((await save.boundingBox())!.y).toBe(top);
      await save.click();
      await expect(button(pl.visit.move)).toBeInViewport({ ratio: 1 });
      const settle = visitCheckout(page).open;
      await expect(settle).toHaveCount(0);
      await page.clock.fastForward(61000);
      await expect(page.getByText(pl.visit.status.confirmed, { exact: true })).toHaveCSS(
        'background-color',
        'rgb(25, 25, 25)',
      );
      await expect(settle).toBeInViewport({ ratio: 1 });
      await button('Przyszedł').click();
      await expect(page.getByText(pl.visit.status.completed, { exact: true })).toBeVisible();
      await settle.click();
      const { method, pay } = visitCheckout(page);
      await method('transfer').click();
      await expect(pay).toBeInViewport({ ratio: 1 });
      await pay.click();
      await expect(page.getByText('✓ Opłacono · przelew', { exact: true })).toBeVisible();
      await expect(settle).toHaveCount(0);
      await expect(page.getByText(pl.visit.status.completed, { exact: true })).toHaveCSS(
        'background-color',
        'rgb(255, 255, 255)',
      );
    });
  });
}
