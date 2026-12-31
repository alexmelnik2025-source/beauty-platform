import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { chosenTime, openOtherTime } from './new-visit';

const app = useAuditPreview();
const date = '2027-01-15';
const base = '**' + auditBase;
const staff = { id: 'anna', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  durationMinutes: 60,
  priceGrosze: 9000,
  sortOrder: 0,
  staffIds: ['anna'],
};
const customer = { name: 'Ola Nowak', phone: '+48600100200', email: 'ola@example.com' };

for (const width of [320, 390]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('books a waiting client after work and shows the visit in the calendar', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner', { bookOutsideHours: true });
      await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
      const reply = (path: string, json: unknown) => page.route(path, (r) => r.fulfill({ json }));
      await reply(base + '/staff', [staff]);
      await reply(base + '/services', [service]);
      await reply(base + '/availability?*', {
        timezone: 'Europe/Warsaw',
        durationMinutes: 60,
        slots: [],
      });
      await reply('**/v1/organizations/org/customers?*', []);
      await reply(base + '/waitlist?*', {
        from: date,
        items: [
          {
            ...customer,
            id: 'waiting',
            date,
            createdAt: date + 'T06:00:00Z',
            status: 'waiting',
            serviceId: service.id,
            serviceName: service.name,
            staffId: staff.id,
            staffName: staff.displayName,
          },
        ],
      });
      const visit = {
        id: 'saved',
        date,
        time: '18:00',
        start: date + 'T17:00:00.000Z',
        end: date + 'T18:00:00.000Z',
        status: 'confirmed',
        source: 'manual',
        version: 1,
        staff,
        service,
        customer: { ...customer, id: 'ola' },
        durationMinutes: 60,
        priceGrosze: 9000,
        tipGrosze: 0,
        paidAt: null,
      };
      const writes: unknown[] = [];
      await page.route(base + '/calendar?*', (r) =>
        r.fulfill({
          json: {
            from: date,
            to: date,
            location: {
              id: 'loc',
              name: 'Studio DR',
              timezone: 'Europe/Warsaw',
              currency: 'PLN',
              slotStepMinutes: 15,
            },
            staff: [{ ...staff, days: [{ date, intervals: [{ start: '09:00', end: '18:00' }] }] }],
            timeOff: [],
            blocks: [],
            appointments: writes.length ? [visit] : [],
          },
        }),
      );
      await page.route(base + '/appointments', (r) => {
        writes.push(r.request().postDataJSON());
        return r.fulfill({ status: 201, json: visit });
      });
      await reply(base + '/appointments/saved', visit);
      await reply(base + '/appointments/saved/photos', { items: [] });
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await page.goto(app());
      await page.getByTestId('calendar-summary-action').click();
      const waiting = button(new RegExp(pl.day.waiting + '$'));
      await waiting.click();
      const book = button(fill(pl.waitlist.bookFor, { name: customer.name }));
      await book.click();
      await openOtherTime(page, pl.newVisit);
      await expectAuditTextFits(button('Przed pracą'));
      await button('Przed pracą').click();
      await expect(chosenTime(page, pl.newVisit, '08:00 · poza godzinami pracy')).toBeVisible();
      await button(pl.newVisit.change + ': ' + pl.newVisit.time).click();
      await page.getByRole('textbox', { name: 'poza godzinami pracy' }).fill('1935');
      await expect(page.getByText('19:35 · poza godzinami pracy')).toBeVisible();
      await expectAuditTextFits(button('Po pracy'));
      await button('Po pracy').click();
      await expect(chosenTime(page, pl.newVisit, '18:00 · poza godzinami pracy')).toBeVisible();
      await button(pl.newVisit.save + ' · 90 zł').click();
      await expect(page.getByRole('heading', { name: pl.newVisit.title })).toHaveCount(0);
      await button(pl.visit.back).click();
      await expect
        .poll(() => writes)
        .toEqual([
          {
            serviceId: 'cut',
            staffId: 'anna',
            customer: { ...customer, locale: 'pl' },
            start: visit.start,
            allowOutsideHours: true,
          },
        ]);
      await expect(page.getByText('18:00–19:00', { exact: true }).first()).toBeVisible();
      await expect(page.getByText(customer.name, { exact: true }).first()).toBeVisible();
      await page.getByTestId('calendar-summary-action').click();
      await waiting.click();
      await expect(page.getByText('Zarezerwowano z listy')).toBeVisible();
      await expect(book).toHaveCount(0);
    });
  });
}
