import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const t = DICTIONARIES.pl;
test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  timezoneId: 'America/Los_Angeles',
  locale: 'pl-PL',
});

test('closes the Warsaw till after midnight on the clock change day with Arabic amounts', async ({
  page,
}) => {
  const date = '2026-10-25';
  const name = 'Aleksandra Katarzyna Kowalska-Wiśniewska';
  await page.clock.setFixedTime(new Date('2026-10-24T22:30:00Z'));
  await installAuditSession(page, 'owner');
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        scope: 'location',
        controlled: true,
        servicesGrosze: 123456789,
        productsGrosze: 0,
        staff: [
          {
            id: 'one',
            name,
            visits: [],
            settled: true,
            snapshot: 'closed',
            clients: 1,
            totalGrosze: 123456789,
            cashGrosze: 1,
            cardGrosze: 123456788,
            tipsOutGrosze: 0,
            missing: 0,
          },
        ],
      },
    }),
  );
  const till = { date, controlled: true, expectedCashGrosze: 1, close: null };
  await page.route(base + '/reports/till-close?*', (r) => r.fulfill({ json: till }));
  await page.route(base + '/reports/till-close', (r) =>
    r.fulfill({ json: { ...till, close: { closedByName: name } } }),
  );
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  const title = t.accounting.till + ' · 25.10';
  await page.getByRole('button', { name: t.day.tillClose, exact: true }).click();
  const heading = page.getByRole('heading', { name: title });
  await expect(heading).toBeVisible();
  await heading.evaluate((el) => {
    const before = parseFloat(getComputedStyle(el).fontSize);
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const prop of ['font-size', 'line-height']) {
          const size = rule.style.getPropertyValue(prop);
          if (size.endsWith('px')) rule.style.setProperty(prop, parseFloat(size) * 2 + 'px');
        }
      }
    if (parseFloat(getComputedStyle(el).fontSize) !== before * 2)
      throw new Error('Text was not doubled');
  });
  await expectAuditTextFits(page.getByText(name, { exact: true }));
  await expectAuditTextFits(page.getByText('1 234 567,89 zł', { exact: true }));
  await page.getByLabel(t.accounting.counted, { exact: true }).fill('٠٫٠١');
  await page.getByLabel(t.accounting.fiscal, { exact: true }).fill('١ ٢٣٤,٥٠');
  const write = page.waitForRequest(
    (r) => r.method() === 'PUT' && r.url().endsWith('/reports/till-close'),
  );
  await page.getByRole('button', { name: t.day.tillClose, exact: true }).click();
  expect((await write).postDataJSON()).toMatchObject({
    date,
    countedCashGrosze: 1,
    fiscal: { totalGrosze: 123450 },
  });
});

test('a late reminder opens the closed shift without another confirmation or till read', async ({
  page,
}) => {
  const date = '2026-03-29';
  await page.clock.setFixedTime(new Date('2026-03-29T22:30:00Z'));
  await installAuditSession(page, 'staff');
  await page.route(base + '/calendar?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json: {
        from: params.get('from'),
        to: params.get('to'),
        location: {
          id: 'loc',
          name: 'Studio DR',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: 15,
        },
        staff: [],
        appointments: [],
        timeOff: [],
        blocks: [],
        settle: { date, staffId: 'one', required: true, missing: 0, missingGrosze: 0 },
      },
    });
  });
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // The calendar behind it reads the plan of the day (N34).
    if (url.pathname.includes('/reports/') && !url.pathname.endsWith('/plan'))
      requests.push(
        request.method() + ' ' + url.pathname.split('/').pop() + ' ' + url.searchParams.get('date'),
      );
  });
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        controlled: true,
        scope: 'own',
        servicesGrosze: 1,
        productsGrosze: 0,
        staff: [
          {
            id: 'one',
            name: 'Anna',
            settled: true,
            visits: [],
            snapshot: 'closed',
            clients: 1,
            totalGrosze: 1,
            cashGrosze: 1,
            cardGrosze: 0,
            tipsOutGrosze: 0,
            missing: 0,
          },
        ],
      },
    }),
  );
  await page.goto(preview());
  await page.getByRole('button', { name: t.accounting.finish, exact: true }).click();
  await expect(page.getByRole('heading', { name: t.accounting.myDay + ' · 29.03' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: t.accounting.finished, exact: true }),
  ).toBeDisabled();
  expect(requests).toEqual(['GET settlement ' + date]);
});
