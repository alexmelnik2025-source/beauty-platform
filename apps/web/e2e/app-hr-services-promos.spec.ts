import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL', isMobile: true });
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

async function open(page: Page, section: string) {
  await page.goto(app.url);
  await openBusinessMenu(page, section);
  await scaleAuditText(page, page.getByRole('heading', { name: section, exact: true }));
}

test('creates an uncategorized service with no staff after correcting both fields', async ({
  page,
}) => {
  const u = pl.services;
  const name = 'Konsultacja przed pierwszą wizytą';
  const services: Record<string, unknown>[] = [];
  await page.route(base + '/staff', (route) => route.fulfill({ json: [] }));
  await page.route(base + '/service-categories', (route) => route.fulfill({ json: [] }));
  await page.route(base + '/staff-prices', (route) =>
    route.fulfill({ json: { prices: [], durations: [] } }),
  );
  await page.route(base + '/services', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: services });
    const data = {
      ...route.request().postDataJSON(),
      id: 'consultation',
      sortOrder: 0,
      version: 1,
    };
    services.push(data);
    return route.fulfill({ status: 201, json: data });
  });
  await open(page, u.open);
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: u.none }));
  await button(page, u.addService).click();
  await field(page, u.name).fill(name);
  const price = field(page, fill(u.price, { currency: 'PLN' }));
  const duration = field(page, u.duration);
  await price.fill('10,0 5');
  await duration.fill('0');
  await button(page, u.save).click();
  await expect(price).toHaveAccessibleDescription('! ' + u.problem.price);
  await price.fill('10,05');
  await button(page, u.save).click();
  await expect(duration).toHaveAccessibleDescription('! ' + u.problem.duration);
  await expectAuditTextFits(page.getByRole('alert'));
  expect(services).toHaveLength(0);
  await duration.fill('5');
  await button(page, u.save).click();
  await expect(page.getByRole('heading', { name: u.other })).toBeVisible();
  const row = button(page, name);
  await expect(row).toHaveAccessibleDescription(/5 min.*10,05.*Nikt jej nie wykonuje/);
  await expectAuditTextFits(row);
  expect(services).toMatchObject([
    { priceGrosze: 1005, durationMinutes: 5, categoryId: null, staffIds: [] },
  ]);
  await field(page, pl.navigation.searchServices).fill('nieznana');
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: pl.navigation.noServices }));
});

test('associates day and percent errors with the controls and saves overlapping hours', async ({
  page,
}) => {
  const h = pl.happyHours;
  const rules: Record<string, unknown>[] = [];
  await page.route(base + '/happy-hours', (route) => {
    if (route.request().method() === 'PUT') {
      const incoming = route.request().postDataJSON().rules as Record<string, unknown>[];
      rules.splice(
        0,
        rules.length,
        ...incoming.map((r, i) => ({ kind: 'hours', lastMinuteHours: null, ...r, id: String(i) })),
      );
    }
    return route.fulfill({ json: { rules } });
  });
  await open(page, h.open);
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: h.empty }));
  async function startRule() {
    await button(page, h.add).click();
    await button(page, h.scheduled).click();
  }
  await startRule();
  await button(page, h.save).click();
  const days = page.getByRole('group', { name: h.days });
  await expect(days).toHaveAccessibleDescription('! ' + h.problem.days);
  const weekday = days.getByRole('button', { name: 'wt.', exact: true });
  for (const label of [h.start, h.end]) {
    const fits = await field(page, label).evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input);
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.font = style.fontSize + ' ' + style.fontFamily;
      const available =
        input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return canvas.measureText(input.placeholder).width <= available;
    });
    expect(fits, label).toBe(true);
  }
  await weekday.click();
  await expect(weekday).toHaveAttribute('aria-pressed', 'true');
  await field(page, h.start).fill('9:00');
  await field(page, h.end).fill('12:00');
  const percent = field(page, h.percent);
  await percent.fill('91');
  await button(page, h.save).click();
  await expect(percent).toHaveAccessibleDescription('! ' + h.problem.percent);
  await expectAuditTextFits(page.getByRole('alert'));
  expect(rules).toHaveLength(0);
  await percent.fill('1');
  await button(page, h.save).click();
  await expect(page.getByText('−1%', { exact: true })).toBeVisible();
  await startRule();
  await weekday.click();
  await field(page, h.start).fill('11:00');
  await field(page, h.end).fill('14:00');
  await percent.fill('90');
  await button(page, h.save).click();
  for (const summary of ['wt. · 09:00–12:00', 'wt. · 11:00–14:00']) {
    await expectAuditTextFits(page.getByText(summary, { exact: true }));
    await expect(button(page, fill(h.removeOne, { what: summary }))).toBeEnabled();
  }
  expect(rules).toMatchObject([
    { weekdays: [2], start: '09:00', end: '12:00', discountPercent: 1 },
    { weekdays: [2], start: '11:00', end: '14:00', discountPercent: 90 },
  ]);
});

test('shows a readable empty state instead of sharing a missing salon address', async ({
  page,
}) => {
  const b = pl.bookingLink;
  await page.route(base, (route) =>
    route.fulfill({ json: { name: 'Studio', defaultLocale: 'pl', onlineBookingEnabled: true } }),
  );
  await open(page, b.open);
  await expectAuditTextFits(
    page.getByRole('status').filter({ hasText: fill(pl.salon.missing, { list: b.title }) }),
  );
  await expect(page.getByRole('img')).toHaveCount(0);
  await expect(
    page.getByRole('button', {
      name: new RegExp(b.share + '|' + b.shortShare + '|' + b.embedCopy),
    }),
  ).toHaveCount(0);
  await expect(button(page, 'Anna')).toHaveCount(0);
  await expect(button(page, b.back)).toBeEnabled();
});
