import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import type { Rule } from '../../mobile-business/src/happyHours';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';

const url = useAuditPreview();
const base = '**' + auditBase;
const date = '2026-12-01';

async function target(control: Locator) {
  await expect(control).toHaveAccessibleName(/\S/);
  const box = await control.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const d = t.day;
  const h = t.happyHours;
  test.describe(locale, () => {
    test.use({
      locale,
      isMobile: true,
      viewport: { width: locale === 'pl' || locale === 'ru' ? 320 : 390, height: 900 },
    });
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await installAuditSession(page, 'owner');
      await page.addInitScript(() =>
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = '* { -webkit-text-size-adjust: 130% !important }';
          document.head.append(style);
        }),
      );
    });

    test('owner checks a lost movement response, a failed deletion and a partial close', async ({
      page,
    }) => {
      const movement = {
        id: 'new',
        kind: 'out',
        amountGrosze: 1250,
        note: 'CW',
        createdByName: 'Anna',
        createdAt: date + 'T12:00:00Z',
      };
      const report = {
        date,
        currency: 'PLN',
        visitsCashGrosze: 2500,
        expectedCashGrosze: 2500,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        close: null,
        unclosedDay: null,
        otherPayments: [{ method: 'card', totalGrosze: 1000, visits: 1, vouchers: 0 }],
        movements: [{ ...movement, id: 'old' }],
      };
      await page.route(base + '/reports?*', (route) =>
        route.fulfill({
          json: {
            from: date,
            to: date,
            scope: 'location',
            location: { currency: 'PLN' },
            totals: { completed: 2, paid: 2, revenueGrosze: 3500 },
            payments: [],
            tips: { totalGrosze: 0 },
          },
        }),
      );
      let posts = 0,
        reads = 0,
        cards = 0;
      let interruptEditor = true;
      await page.route(base + '/reports/till-close?*', async (route) => {
        reads++;
        // The summary and reminder use the same endpoint before the editor mounts.
        if (interruptEditor && (await page.getByTestId('till').count()))
          return route.abort('connectionreset');
        return route.fulfill({ json: report });
      });
      await page.route(base + '/reports/till-movements', (route) => {
        posts++;
        report.movements.push(movement);
        return route.abort('connectionreset');
      });
      await page.route(base + '/reports/till-movements/new', (route) =>
        route.abort('connectionreset'),
      );
      await page.route(base + '/till-check?*', (route) =>
        route.fulfill({ json: { date, card: { countedGrosze: null } } }),
      );
      await page.route(base + '/till-check/card', (route) => {
        cards++;
        return route.fulfill({ json: { date, card: { countedGrosze: 1000 } } });
      });
      await page.route(base + '/reports/till-close', (route) => route.abort('connectionreset'));
      await page.goto(url());
      await page.getByTestId('calendar-summary-action').click();
      const till = page.getByTestId('till');
      const button = (name: string) => till.getByRole('button', { name, exact: true });
      const refresh = button(d.refresh + ': ' + d.tillClose);
      await expect(till.getByRole('alert')).toHaveText(t.error.network);
      await target(refresh);
      interruptEditor = false;
      await refresh.click();
      await till.getByRole('button', { name: t.navigation.more }).click();
      await button(d.tillMove).click();
      const form = till.getByTestId('till-move-form');
      const amount = form.getByLabel(fill(d.tillMoveAmount, { currency: 'PLN' }));
      await amount.fill('12,50');
      await form.getByLabel(d.tillMoveNote).fill('CW');
      for (const control of [
        amount,
        button(d.tillSave),
        form.getByRole('radio', { name: d.tillMoveOut, exact: true }),
      ])
        await target(control);
      await button(d.tillSave).click();
      await expect(form.getByRole('alert')).toHaveText(t.error.network);
      await expect(amount).toHaveValue('12,50');
      const before = reads;
      await button(d.tillSave).click();
      await expect(form).toHaveCount(0);
      expect(reads).toBeGreaterThan(before);
      expect(posts).toBe(1);
      const rows = till.getByTestId('till-moves');
      const remove = rows.getByRole('button', { name: /CW/ });
      await expect(remove).toHaveCount(2);
      await target(remove.last());
      await remove.last().click();
      await expect(remove.last().locator('..').getByRole('alert')).toHaveText(t.error.network);
      await expect(remove.first().locator('..').getByRole('alert')).toHaveCount(0);
      await page.getByRole('button', { name: d.tillClose, exact: true }).click();
      const count = till.getByTestId('till-close-form');
      const counted = count.getByLabel(fill(d.tillCounted, { currency: 'PLN' }));
      await counted.fill('25');
      const card = count.getByLabel(t.tillCheck.card + ' (PLN)');
      await card.fill('10');
      await target(count.getByRole('checkbox', { name: d.tillNonCashChecked }));
      await button(d.tillSave).click();
      const error = count.getByRole('alert');
      await expect(error).toContainText(d.tillClose);
      await expect(error).toContainText(t.tillCheck.card);
      await expect(error).toContainText(t.error.network);
      await expect(counted).toHaveValue('25');
      await expect(card).toHaveValue('10');
      expect(cards).toBe(1);
    });

    test('owner can refresh missing names, keep another rule and reconcile a lost PUT', async ({
      page,
    }) => {
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const rule: Rule = {
        id: 'a',
        kind: 'hours',
        start: '09:00',
        end: '11:00',
        weekdays: [1],
        staffIds: ['staff'],
        serviceIds: [],
        lastMinuteHours: null,
        discountPercent: 15,
      };
      let rules = [rule];
      let writes = 0;
      await page.route(base + '/happy-hours', (route) => {
        if (route.request().method() === 'PUT') {
          writes++;
          rules = route
            .request()
            .postDataJSON()
            .rules.map((r: Rule, i: number) => ({ ...r, id: String(i) }));
          return route.abort('connectionreset');
        }
        return route.fulfill({ json: { rules } });
      });
      await page.goto(url());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.route(
        base + (locale === 'pl' || locale === 'uk' ? '/staff' : '/services'),
        (route) => route.abort('connectionreset'),
        { times: 1 },
      );
      await button(h.open).click();
      await expect(page.getByText('−15%')).toBeVisible();
      await expectAuditTextFits(page.getByText(t.error.network, { exact: true }));
      await target(button(d.refresh));
      await button(d.refresh).click();
      await expect(page.getByText(t.error.network, { exact: true })).toHaveCount(0);
      await button(h.add).click();
      await button(h.lastMinute).click();
      const hours = page.getByLabel(h.lastMinuteHours);
      await hours.fill('12');
      await page.getByLabel(h.percent).fill('35');
      await target(hours);
      await target(button(h.save));
      rules.push({ ...rule, id: 'b', discountPercent: 20 });
      await button(h.save).click();
      await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
      expect(rules.map((r) => r.discountPercent)).toEqual([15, 20, 35]);
      await button(h.back).click();
      await button(h.open).click();
      await expect(hours).toHaveValue('12');
      await button(h.save).click();
      await expect(page.getByText(h.promotionSaved)).toBeVisible();
      await expect(page.getByText('−35%')).toHaveCount(1);
      expect(writes).toBe(1);
    });
  });
}
