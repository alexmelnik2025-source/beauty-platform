import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, expectAuditTextFits } from './audit-business';
import { serveApp } from './mobile-app';
import { chosenTime, openDetails, openNewClient } from './new-visit';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const date = '2027-01-15';
const base = '**' + auditBase;
const n = DICTIONARIES.pl.newVisit;

async function touchTarget(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

for (const width of [320, 1280]) {
  test.describe(`Polish booking at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('retries the search, keeps a client without a phone after a conflict and saves once', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
      await installAuditSession(page, 'owner');
      const staff = ['Anna', 'Ola'].map((displayName) => ({
        id: displayName,
        displayName,
        active: true,
        serviceIds: ['cut'],
        sortOrder: 0,
      }));
      await page.route(base + '/staff', (r) => r.fulfill({ json: staff }));
      await page.route(base + '/services', (r) =>
        r.fulfill({
          json: [
            {
              id: 'cut',
              name: 'Strzyżenie',
              active: true,
              durationMinutes: 30,
              priceGrosze: 9000,
              sortOrder: 0,
              staffIds: ['Anna', 'Ola'],
            },
          ],
        }),
      );
      const writes: unknown[] = [];
      await page.route(base + '/availability?*', (r) =>
        r.fulfill({
          json: {
            timezone: 'Europe/Warsaw',
            durationMinutes: 30,
            slots: (writes.length ? [11] : [10, 11]).map((hour) => ({
              date,
              time: hour + ':00',
              start: date + 'T' + String(hour - 1).padStart(2, '0') + ':00:00Z',
              staffIds: ['Ola'],
            })),
          },
        }),
      );
      let searches = 0;
      await page.route('**/v1/organizations/org/customers?*', (r) => {
        if (new URL(r.request().url()).searchParams.get('search') !== 'Łu')
          return r.fulfill({ json: [] });
        return ++searches === 1
          ? r.abort('connectionreset')
          : r.fulfill({ json: [{ id: 'customer', name: 'Łucja', phone: null, email: null }] });
      });
      await page.route(base + '/appointments', (r) => {
        writes.push(r.request().postDataJSON());
        return writes.length === 1
          ? r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } })
          : r.fulfill({ status: 201, json: { id: 'saved', date } });
      });
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      await page.goto(app.url);
      await button(DICTIONARIES.pl.day.actions).click();
      await button(n.title).click();
      const heading = page.getByRole('heading', { name: n.title });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(before * 1.3, 1);
      await button(/^Strzyżenie ·/).click();
      await button('Ola').click();
      for (const label of [n.service, n.staff]) await touchTarget(button(n.change + ': ' + label));
      await touchTarget(button('10:00'));
      await button('10:00').click();
      await expect(chosenTime(page, n, '10:00')).toBeVisible();
      await expect(button('11:00')).toHaveCount(0);
      await touchTarget(button(n.change + ': ' + n.time));
      await openDetails(page, n);
      await field(n.note).fill('LR');
      await openNewClient(page, n, 'Łucja');
      await expect(field(n.name)).toHaveValue('Łucja');
      await button(n.save + ' · 90 zł').click();
      await expect(field(n.phone)).toHaveAccessibleDescription('! ' + n.badPhone);
      expect(writes).toHaveLength(0);
      await button(n.changeClient).click();
      const search = field(n.search);
      await search.fill('Brak');
      await expect(page.getByText(n.noResults, { exact: true })).toBeVisible();
      await search.fill('Łu');
      await expect(search.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
        DICTIONARIES.pl.offline.title,
      );
      await expect(search).toHaveValue('Łu');
      await page.getByRole('button', { name: DICTIONARIES.pl.offline.retry, exact: true }).click();
      await button('Łucja').click();
      const save = button(n.save + ' · 90 zł');
      await save.click();
      const group = page.getByRole('group', { name: n.time, exact: true });
      await expect(group).toHaveAccessibleDescription('! ' + n.problem.taken);
      await expectAuditTextFits(group.getByRole('alert'));
      await expect(button('10:00')).toHaveCount(0);
      await expect(page.getByText('✓ Łucja', { exact: true })).toBeVisible();
      await expect(field(n.note)).toHaveValue('LR');
      await button('11:00').click();
      await touchTarget(save);
      await save.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(save).toHaveCount(0);
      const body = { serviceId: 'cut', staffId: 'Ola', customerId: 'customer', note: 'LR' };
      expect(writes).toEqual([
        { ...body, start: date + 'T09:00:00Z' },
        { ...body, start: date + 'T10:00:00Z' },
      ]);
    });
  });
}
for (const language of ['en', 'uk', 'ru'] as const) {
  test.describe(language, () => {
    test.use({ locale: language });
    test('shows translated service selection and empty state', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.goto(app.url);
      const labels = DICTIONARIES[language].newVisit;
      await page.getByRole('button', { name: DICTIONARIES[language].day.actions }).click();
      await page.getByRole('button', { name: labels.title, exact: true }).click();
      await expect(page.getByRole('heading', { name: labels.title })).toBeVisible();
      await expect(page.getByText(labels.noServices, { exact: true })).toBeVisible();
    });
  });
}
