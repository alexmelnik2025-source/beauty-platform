import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { openDetails, openNewClient } from './new-visit';

const url = useAuditPreview();
const date = '2027-01-15';
const tomorrow = '2027-01-16';
const base = '**' + auditBase;
const n = pl.newVisit;

for (const width of [320, 390]) {
  test.describe(`New visit at ${width}px and 200% text`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true });
    test('switches new clients, retries offline search and recovers from a taken slot', async ({
      page,
    }) => {
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
      await page.route(base + '/staff', (r) =>
        r.fulfill({
          json: [
            { id: 'staff', displayName: 'Ola', active: true, serviceIds: ['cut'], sortOrder: 0 },
          ],
        }),
      );
      await page.route(base + '/services', (r) =>
        r.fulfill({
          json: [
            {
              id: 'cut',
              name: 'Strzyżenie',
              active: true,
              staffIds: ['staff'],
              sortOrder: 0,
              durationMinutes: 30,
              priceGrosze: 9000,
            },
          ],
        }),
      );
      const writes: unknown[] = [];
      await page.route(base + '/availability?*', (r) => {
        const day = new URL(r.request().url()).searchParams.get('from');
        const slots =
          writes.length && day === date
            ? []
            : [{ date: day, time: '10:00', start: day + 'T09:00:00Z', staffIds: ['staff'] }];
        return r.fulfill({ json: { durationMinutes: 30, slots } });
      });
      await page.route(base + '/appointments', (r) => {
        writes.push(r.request().postDataJSON());
        return writes.length === 1
          ? r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } })
          : r.fulfill({ status: 201, json: { id: 'saved', date: tomorrow } });
      });
      await page.route('**/v1/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
      await openAuditSalon(page, url());
      await button(pl.day.actions).click();
      await button(n.title).click();
      const heading = page.getByRole('heading', { name: n.title });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(normal * 2, 1);
      await button(n.back).click();
      await button(pl.day.actions).click();
      await button(n.title).click();
      expect(writes).toHaveLength(0);
      await button(/^Strzyżenie/).click();
      await button('10:00').click();
      await openNewClient(page, n, 'Marek');
      await field(n.phone).fill('600100200');
      await openDetails(page, n);
      await field(n.email).fill('marek@example.com');
      await button(n.changeClient).click();
      await page.route('**/v1/organizations/org/customers?*', (r) => r.abort('connectionreset'), {
        times: 1,
      });
      await field(n.search).fill('Ewa');
      await button(pl.offline.retry).click();
      await expect(page.getByText(n.noResults, { exact: true })).toBeVisible();
      await button(n.addClient).click();
      await expect(field(n.name)).toHaveValue('Ewa');
      await expect(field(n.phone)).toHaveValue('', { timeout: 2000 });
      await expect(field(n.email)).toHaveValue('');
      await page.setViewportSize({ width, height: 400 });
      await field(n.phone).fill('600100300');
      await expect(field(n.phone)).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width, height: 740 });
      const save = button(/^Zapisz wizytę/);
      await expectAuditTextFits(save);
      await save.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(page.getByText(n.noTimes, { exact: true })).toBeVisible();
      await expectAuditTextFits(
        page.getByRole('group', { name: n.time, exact: true }).getByRole('alert'),
      );
      await expect(field(n.phone)).toHaveValue('600100300');
      expect(writes).toHaveLength(1);
      await button(n.nextDay).click();
      await button('10:00').click();
      await save.click();
      await expect(save).toHaveCount(0);
      expect(writes).toEqual(
        [date, tomorrow].map((day) => ({
          serviceId: 'cut',
          staffId: 'staff',
          start: day + 'T09:00:00Z',
          customer: { name: 'Ewa', phone: '+48600100300', locale: 'pl' },
        })),
      );
    });
  });
}
