import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const name = 'Koloryzacja wielotonowa z regeneracją, strzyżeniem i modelowaniem długich włosów';
const staff = ['Anna Kowalska-Nowak', 'Maria Zielińska'];
const categories = ['Koloryzacja', 'Stylizacja'] as const;
const service = {
  id: 'color',
  categoryId: '0',
  name,
  active: true,
  staffIds: ['0', '1'],
  priceGrosze: 25000,
  durationMinutes: 120,
  bufferMinutes: 0,
  description: null,
  wishPhotos: false,
  version: 1,
  sortOrder: 0,
};

async function catalog(page: Page, role: 'owner' | 'staff') {
  await installAuditSession(page, role, { manageServices: true, manageSettings: true });
  const fixtures = {
    'service-categories': categories.map((name, i) => ({
      name,
      id: String(i),
      sortOrder: i,
      version: 1,
    })),
    services: [service, { ...service, id: 'style', categoryId: '1', name: 'Loki' }],
    staff: staff.map((displayName, i) => ({
      id: String(i),
      displayName,
      active: true,
      userId: role === 'staff' && i === 0 ? 'user' : null,
      sortOrder: i,
      serviceIds: ['color', 'style'],
    })),
    'staff-prices': {
      prices: [129950, 34900].map((priceGrosze, i) => ({
        priceGrosze,
        serviceId: 'color',
        staffId: String(i),
      })),
      durations: [],
    },
    'happy-hours': { rules: [] },
  };
  for (const [path, json] of Object.entries(fixtures)) {
    await page.route('**' + auditBase + '/' + path, (r) => r.fulfill({ json }));
  }
}

async function checkScreen(page: Page) {
  await expect(page.locator('body')).not.toContainText(/undefined|NaN/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
  for (const control of await page
    .locator('[role="button"],[role="radio"],[role="checkbox"]')
    .all()) {
    await expect(control).toHaveAccessibleName(/\S/);
    const box = (await control.boundingBox())!;
    expect(Math.min(box.width, box.height), control.toString()).toBeGreaterThanOrEqual(44);
    await expectAuditTextFits(control);
  }
}

async function lastItem(item: Locator) {
  await item.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await expect(item).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(item);
  const capsule = item.page().getByRole('tablist').locator('..');
  if (await capsule.isVisible()) {
    const box = (await item.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await capsule.boundingBox())!.y);
  }
}

for (const locale of ['pl', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const u = t.services;
  const h = t.happyHours;
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px and 130% text', () => {
      test.use({ viewport: { width, height: 740 }, locale, isMobile: true });
      for (const role of ['owner', 'staff'] as const) {
        test(
          role + ' can read services, staff rates, category errors and promotions',
          async ({ page }) => {
            await catalog(page, role);
            const button = (name: string) => page.getByRole('button', { name, exact: true });
            const label = (value: string) => page.getByText(value, { exact: true });
            const field = (name: string) => page.getByRole('textbox', { name, exact: true });
            await page.goto(url());
            const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
            const font = () =>
              more
                .getByText(t.navigation.more)
                .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
            const normal = await font();
            await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
            expect(await font()).toBeCloseTo(normal * 1.3, 1);
            await more.click();
            await button(u.open).click();
            for (const [i, category] of categories.entries()) {
              const heading = page.getByRole('heading', { name: category, exact: true });
              await expectAuditTextFits(heading);
              // Each heading and service now occupies its own list cell.
              const next = heading.locator(
                'xpath=following::*[@role="button" or @role="heading"][1]',
              );
              await expect(next.and(button(i === 0 ? name : 'Loki'))).toBeVisible();
            }
            await checkScreen(page);
            const lines = await button(name)
              .getByText(name, { exact: true })
              .evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
              });
            expect(lines).toBeGreaterThan(1);
            await lastItem(label(u.hint));
            await button(name).click();
            await expect(button(u.edit + ': ' + name)).toBeVisible();
            await checkScreen(page);
            await button(u.edit + ': ' + name).click();
            const group = page.getByRole('radiogroup', { name: u.category });
            await expectAuditTextFits(label(u.category));
            await expect(group.getByRole('radio', { name: categories[0] })).toBeChecked();
            for (const [i, member] of staff.entries()) {
              await expectAuditTextFits(label(fill(u.ownHint, { name: member })));
              const price = field(fill(u.ownPrice, { name: member, currency: 'PLN' }));
              await expect(price).toHaveValue(i === 0 ? '1299,50' : '349');
              expect(
                await price.evaluate((el) => el.scrollWidth - el.clientWidth),
              ).toBeLessThanOrEqual(1);
            }
            await checkScreen(page);
            await button(u.newCategory).click();
            const category = field(u.categoryNameLabel);
            await category.fill('   ');
            await button(u.save).click();
            await expect(category).toHaveAccessibleDescription('! ' + u.problem.category);
            await expectAuditTextFits(page.getByRole('alert'));
            await checkScreen(page);
            await button(u.cancel).click();
            await button(u.back).click();
            await button(h.open).click();
            await lastItem(label(h.empty));
            await checkScreen(page);
            await button(h.back).click();
            const rule = {
              id: 'promo',
              kind: 'hours',
              weekdays: [1, 2, 3, 4, 5, 6, 7],
              start: '09:00',
              end: '12:00',
              discountPercent: 25,
              lastMinuteHours: null,
              staffIds: ['0', '1'],
              serviceIds: ['color'],
            };
            await page.route('**' + auditBase + '/happy-hours', (r) =>
              r.fulfill({ json: { rules: [rule] } }),
            );
            await button(h.open).click();
            const summary = h.everyDay + ' · 09:00–12:00';
            for (const line of [
              '−25%',
              summary,
              h.staff + ': ' + staff.join(', '),
              h.services + ': ' + name,
            ])
              await expectAuditTextFits(label(line));
            await lastItem(button(fill(h.removeOne, { what: summary })));
            await checkScreen(page);
          },
        );
      }
    });
  }
}
