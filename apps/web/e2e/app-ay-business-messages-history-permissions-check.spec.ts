import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const org = '**/v1/organizations/org';

async function layout(page: Page) {
  await expectAuditTextFits(page.locator('#root'));
  const controls = page.locator(
    ':is([role=button],[role=switch],[role=checkbox],[role=radio],input,textarea):visible',
  );
  expect(
    await controls.evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const { width, height, left, right } = node.getBoundingClientRect();
        const name = node.getAttribute('aria-label') || node.textContent?.trim();
        return !name || width < 44 || height < 44 || left < -0.5 || right > innerWidth + 0.5
          ? [{ name, width, height, left, right }]
          : [];
      }),
    ),
  ).toEqual([]);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const { messages: m, rights: r, history: h } = t;
  for (const width of [320, 390]) {
    test.describe('AY ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      for (const role of ['owner', 'manager', 'staff'] as const) {
        test(role + ' at 130%', async ({ page }) => {
          await installAuditSession(page, role);
          const reply = (url: string, json: unknown) =>
            page.route(org + url, (route) => route.fulfill({ json }));
          await reply('/members', []);
          await reply('/invitations', []);
          await reply('/staff-categories', []);
          await reply('/audit-log?*', {
            items:
              width === 320
                ? [
                    {
                      id: 'one',
                      action: 'future.event',
                      entityName: 'Anna',
                      at: '2026-12-17T08:30:00Z',
                    },
                  ]
                : [],
            next: null,
          });
          await openAuditSalon(page, preview());
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          const sample = button(t.vouchers.open).getByText(t.vouchers.open, { exact: true });
          const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(before * 1.3, 1);
          if (role !== 'owner') await expect(button(h.open)).toHaveCount(0);
          if (role === 'staff') {
            await expect(button(m.open)).toHaveCount(0);
            await expect(button(t.businessMenu.teamAndHours)).toHaveCount(0);
            await expect(button(r.open)).toHaveCount(0);
            return;
          }
          await button(m.open).click();
          await page
            .getByRole('button')
            .filter({ has: page.getByText(m.rebook, { exact: true }) })
            .click();
          const toggle = (name: string) => page.getByRole('switch', { name, exact: true }).click();
          await expect(page.getByRole('button', { name: '30', pressed: true })).toBeVisible();
          await page.getByRole('button', { name: m.other, exact: true }).click();
          await page.getByRole('textbox', { name: m.rebookDays }).fill('30');
          await toggle(m.rebookText);
          const input = page.getByRole('textbox', { name: m.rebookText, exact: true });
          await input.fill('   ');
          await page.setViewportSize({ width, height: 360 });
          await expect(input).toBeInViewport({ ratio: 1 });
          await button(m.save).click();
          await expect(input).toBeFocused();
          await expect(input).toHaveAttribute('aria-invalid', 'true');
          await expect(input).toBeInViewport({ ratio: 1 });
          await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
          await input.fill('Anna');
          await expect(page.getByRole('alert')).toHaveCount(0);
          await page.setViewportSize({ width, height: 844 });
          await layout(page);
          await page.getByRole('button', { name: t.visit.close, exact: true }).click();
          await button(m.back).click();
          if (role === 'owner') {
            await page.route(org + '/audit-log?*', (route) => route.abort(), { times: 1 });
            await button(h.open).click();
            await button(t.offline.retry).click();
            if (width === 320) {
              await expect(page.getByRole('listitem')).toContainText(h.otherChange + ': Anna');
              await expect(page.getByText(/future\.event/)).toHaveCount(0);
            } else await expect(page.getByRole('status')).toHaveText(h.empty);
            await layout(page);
            await button(h.back).click();
          }
          await button(t.businessMenu.teamAndHours).click();
          await button(t.navigation.more).click();
          await button(r.open).click();
          await expect(page.getByText(r.noPeople)).toBeVisible();
          await expect(page.getByText(r.noCategories)).toBeVisible();
          if (role === 'manager') await expect(button(r.addCategory)).toHaveCount(0);
          else {
            await button(r.addCategory).click();
            // «Zapisz» comes with the first change.
            await page.getByRole('textbox', { name: r.categoryName, exact: true }).fill(' ');
            await button(r.save).click();
            await expect(page.getByLabel(r.categoryName, { exact: true })).toBeFocused();
            await expect(page.getByRole('alert')).toContainText(r.noName);
            await expect(page.getByRole('checkbox', { name: r.frontDesk })).toBeVisible();
            await expect(page.getByText(/frontDesk|manageSettings|manageShop/)).toHaveCount(0);
          }
          await layout(page);
        });
      }
    });
  }
}
