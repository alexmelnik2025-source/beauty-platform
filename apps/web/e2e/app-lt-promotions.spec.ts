import { expect, test, type Page } from '@playwright/test';
import type { HappyHourRule } from '../../mobile-business/src/api';
import type { Rule } from '../../mobile-business/src/happyHours';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ locale: 'pl-PL' });
const h = DICTIONARIES.pl.happyHours;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const endpoint = '**' + auditBase + '/happy-hours';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

for (const width of [320, 1280]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true, locale: 'pl-PL' });
    test('replaces overlapping promotions, retries and preserves the mixed list', async ({
      page,
    }) => {
      await page.route('**' + auditBase + '/staff', (route) =>
        route.fulfill({
          json: [{ id: 'a', displayName: 'I', active: true, sortOrder: 0 }],
        }),
      );
      const writes: HappyHourRule[][] = [];
      let rules: Rule[] = [];
      await page.route(endpoint, async (route) => {
        if (route.request().method() === 'PUT') {
          const next: HappyHourRule[] = route.request().postDataJSON().rules;
          writes.push(next);
          if (writes.length === 1) return route.abort('connectionreset');
          rules = next.map((entry, index) => ({
            weekdays: [1, 2, 3, 4, 5, 6, 7],
            start: '00:00',
            end: '24:00',
            kind: 'hours',
            lastMinuteHours: null,
            ...entry,
            id: 'rule-' + index,
          }));
        }
        await route.fulfill({ json: { rules } });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, h.open);
      const empty = page.getByText(h.empty);
      await expect(empty).toBeVisible();
      const fontSize = () => empty.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(before * 1.3, 1);
      await expectAuditTextFits(empty);

      const choose = async (label: string) => {
        await button(page, h.add).click();
        await button(page, label).click();
      };
      await choose(h.lastMinute);
      const window = page.getByRole('textbox', { name: h.lastMinuteHours });
      const percent = page.getByRole('textbox', { name: h.percent });
      const save = button(page, h.save);
      await window.fill('12');
      await percent.fill('91');
      await save.click();
      await expect(percent).toHaveAccessibleDescription('! ' + h.problem.percent);
      await expectAuditTextFits(page.getByRole('alert'));
      await percent.fill('30');
      await save.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        DICTIONARIES.pl.offline.title,
      );
      expect(writes).toHaveLength(1);
      await expect(window).toHaveValue('12');
      await expect(percent).toHaveValue('30');
      await save.click();
      await expect(page.getByText('−30%', { exact: true })).toBeVisible();
      expect(writes[1]).toEqual(writes[0]);
      const retained = {
        kind: 'lastMinute',
        lastMinuteHours: 12,
        discountPercent: 30,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        start: '00:00',
        end: '24:00',
        staffIds: [],
        serviceIds: [],
      };

      async function addHours(start: string, end: string, amount: string) {
        await choose(h.scheduled);
        const day = button(page, 'wt.');
        await button(page, 'Specjaliści: wszyscy').click();
        for (const control of [day, button(page, 'I'), save, percent]) {
          const box = await control.boundingBox();
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
        await day.click();
        await page.getByLabel(h.start).fill(start);
        await page.getByLabel(h.end).fill(end);
        await percent.fill(amount);
        await save.click();
        await expect(page.getByText('−' + amount + '%', { exact: true })).toBeVisible();
      }
      await addHours('10:00', '13:00', '15');
      await addHours('11:00', '14:00', '25');
      expect(writes.at(-1)).toEqual([
        retained,
        {
          kind: 'hours',
          lastMinuteHours: null,
          weekdays: [2],
          start: '10:00',
          end: '13:00',
          discountPercent: 15,
          staffIds: [],
          serviceIds: [],
        },
        {
          weekdays: [2],
          start: '11:00',
          end: '14:00',
          discountPercent: 25,
          staffIds: [],
          serviceIds: [],
        },
      ]);
      await button(page, /Usuń.*10:00–13:00/).click();
      await button(page, h.removeYes).click();
      await expect(page.getByText('−15%', { exact: true })).toHaveCount(0);
      expect(writes.at(-1)).toEqual([
        retained,
        {
          kind: 'hours',
          lastMinuteHours: null,
          weekdays: [2],
          start: '11:00',
          end: '14:00',
          discountPercent: 25,
          staffIds: [],
          serviceIds: [],
        },
      ]);
    });
  });
}

test('a full list permits adding again after one removal', async ({ page }) => {
  const full = Array.from({ length: 20 }, (_, index) => ({
    id: String(index),
    kind: 'hours',
    lastMinuteHours: null,
    weekdays: [2],
    start: '10:00',
    end: '12:00',
    discountPercent: index + 1,
    staffIds: [],
    serviceIds: [],
  }));
  let puts = 0;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { rules: full } });
    puts++;
    const next: HappyHourRule[] = route.request().postDataJSON().rules;
    expect(next.map((rule) => rule.discountPercent)).toEqual(
      full.slice(1).map((rule) => rule.discountPercent),
    );
    return route.fulfill({ json: { rules: full.slice(1) } });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, h.open);
  await expect(button(page, h.add)).toBeDisabled();
  await button(page, /Usuń.*10:00–12:00/)
    .first()
    .click();
  await button(page, h.removeYes).click();
  await expect(button(page, h.add)).toBeEnabled();
  expect(puts).toBe(1);
});

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('renders translated list, chooser and form labels', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const labels = t.happyHours;
      await page.route(endpoint, (route) => route.fulfill({ json: { rules: [] } }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(page, labels.open).click();
      await expect(page.getByRole('heading', { name: labels.title })).toBeVisible();
      await expect(page.getByText(labels.empty)).toBeVisible();
      await button(page, labels.add).click();
      await expect(button(page, labels.scheduled)).toBeVisible();
      await button(page, labels.lastMinute).click();
      await expect(page.getByRole('textbox', { name: labels.lastMinuteHours })).toBeVisible();
      await expect(page.getByRole('textbox', { name: labels.percent })).toBeVisible();
      await expect(page.locator('body')).not.toContainText(/happyHours\.[a-zA-Z]+/);
    });
  });
}
