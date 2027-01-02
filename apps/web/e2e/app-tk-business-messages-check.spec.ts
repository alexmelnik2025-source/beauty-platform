import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const org = '**/v1/organizations/org';
const vouchers = '**' + auditBase + '/gift-vouchers';
const member = {
  membershipId: 'anna',
  role: 'staff',
  status: 'active',
  locationIds: ['loc'],
  user: { id: 'anna', name: 'Anna' },
  version: 1,
  staffCategoryId: null,
  overrides: {},
  permissions: {},
};

async function layout(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const controls = page.locator(
    ':is([role=button],[role=checkbox],[role=switch],[role=radio],input,textarea):visible',
  );
  expect(
    await controls.evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const { left, right, width, height } = node.getBoundingClientRect();
        const name = node.getAttribute('aria-label') || node.textContent?.trim();
        return !name || left < -0.5 || right > innerWidth + 0.5 || width < 44 || height < 44
          ? [{ name, left, right, width, height }]
          : [];
      }),
    ),
  ).toEqual([]);
  await expectAuditTextFits(page.locator('#root'));
}

for (const locale of ['pl', 'ru', 'uk', 'en'] as const) {
  const t = DICTIONARIES[locale];
  const { messages: m, history: h, vouchers: v, rights: r } = t;
  for (const width of [320, 390]) {
    test.describe('TK ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      for (const role of ['owner', 'manager', 'staff'] as const) {
        test(role + ' at 130%', async ({ page }) => {
          await installAuditSession(page, role);
          const reply = (url: string, json: unknown) =>
            page.route(url, (route) => route.fulfill({ json }));
          await reply(org + '/members', [member]);
          await reply(org + '/invitations', []);
          await reply(org + '/staff-categories', [
            { id: 'junior', name: 'Junior', version: 1, memberCount: 0, permissions: {} },
          ]);
          const entry = {
            id: 'first',
            action: 'service.created',
            entityName: 'Studio DR · Anna Kowalska',
            at: '2026-12-16T08:30:00Z',
          };
          await reply(org + '/audit-log?*', { items: width === 320 ? [entry] : [], next: null });
          const failOnce = (path: string) =>
            page.route(
              path,
              (route) => route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } }),
              { times: 1 },
            );
          // The calendar reads the salon too, and the screens share what was read: until the messages
          // are opened nobody gets it.
          let salonBroken = true;
          await page.route('**' + auditBase, (route) =>
            salonBroken
              ? route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } })
              : route.fallback(),
          );
          await failOnce(org + '/audit-log?*');
          await failOnce(org + '/staff-categories');
          let reads = 0;
          let sales = 0;
          const gift = {
            id: 'gift',
            code: 'ABCD1234',
            status: 'active',
            amountGrosze: 10000,
            balanceGrosze: 10000,
            soldDate: '2026-12-16',
            validUntil: null,
          };
          await page.route(vouchers, (route) => {
            if (route.request().method() === 'POST') {
              sales++;
              return route.fulfill({ json: gift });
            }
            reads++;
            return reads === 1
              ? route.abort()
              : route.fulfill({
                  json: {
                    vouchers: sales ? [gift] : [],
                    activeBalanceGrosze: sales ? 10000 : 0,
                    expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
                  },
                });
          });
          await openAuditSalon(page, preview());
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          const sample = button(v.open).getByText(v.open, { exact: true });
          const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(before * 1.3, 1);
          if (role !== 'owner') await expect(button(h.open)).toHaveCount(0);
          if (role === 'staff') {
            await expect(button(m.open)).toHaveCount(0);
            await expect(button(t.businessMenu.teamAndHours)).toHaveCount(0);
            await button(v.open).click();
            await expect(button(v.check)).toBeVisible();
            await expect(button(v.newTitle)).toHaveCount(0);
            await expect(page.getByText(v.listTitle)).toHaveCount(0);
            await layout(page, width);
            expect(reads).toBe(0);
            return;
          }
          await button(v.open).click();
          await expect(button(t.offline.retry)).toBeVisible();
          await expect(page.getByRole('alert')).toHaveCount(1);
          await button(t.offline.retry).click();
          await expect(page.getByText(v.empty)).toBeVisible();
          await expect(page.getByRole('alert')).toHaveCount(0);
          expect(reads).toBe(2);
          await expect(page.getByRole('status')).toHaveCount(0);
          await button(v.newTitle).click();
          await layout(page, width);
          await page.getByLabel(v.amount, { exact: true }).fill('100');
          await button(v.sell).evaluate((element: HTMLElement) => {
            element.click();
            element.click();
          });
          await expect(page.getByRole('status')).toHaveText(fill(v.sold, { code: gift.code }));
          await expect(button(v.show + ' ' + gift.code)).toBeVisible();
          await expect(page.getByText(v.empty)).toHaveCount(0);
          expect(sales).toBe(1);
          await layout(page, width);
          await button(v.back).click();
          const retryRead = async () => {
            await expect(page.getByRole('alert')).toHaveCount(1);
            await button(t.retry).click();
            await expect(page.getByRole('alert')).toHaveCount(0);
          };
          await button(m.open).click();
          await expect(page.getByRole('alert')).toHaveCount(1);
          salonBroken = false;
          await retryRead();
          await expect(page.getByRole('switch', { name: m.reminder })).toBeVisible();
          await page
            .getByRole('button')
            .filter({ has: page.getByText(m.reminder, { exact: true }) })
            .click();
          await expect(page.getByRole('group', { name: m.reminder })).toBeVisible();
          await page.getByRole('button', { name: t.visit.close, exact: true }).click();
          await layout(page, width);
          await button(m.back).click();
          if (role === 'owner') {
            await button(h.open).click();
            await retryRead();
            await expect(
              width === 320
                ? page.getByRole('listitem', { name: /Anna Kowalska/ })
                : page.getByText(h.empty),
            ).toBeVisible();
            await layout(page, width);
            await button(h.back).click();
          }
          await button(t.businessMenu.teamAndHours).click();
          await button(t.navigation.more).click();
          await button(r.open).click();
          await retryRead();
          await expect(page.getByText('Junior', { exact: true })).toBeVisible();
          await expect(
            page.getByText(fill(r.members, { count: '0' }), { exact: true }),
          ).toHaveCount(0);
          const change = button(r.change + ': Anna');
          if (role === 'owner') {
            await change.click();
            await expect(page.getByRole('radio').first()).toBeVisible();
          } else {
            await expect(change).toHaveCount(0);
            await expect(button(r.addCategory)).toHaveCount(0);
          }
          await layout(page, width);
        });
      }
    });
  }
}
