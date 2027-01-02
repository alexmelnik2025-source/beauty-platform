import { todayIn } from '../../mobile-business/src/day';
import { expect, test, type Page } from '@playwright/test';
import type { OpenVisits, StaffAlertSettings } from '../../mobile-business/src/api';
import type { Notice } from '../../mobile-business/src/notifications';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const service = 'Indywidualna konsultacja z pielęgnacją i modelowaniem włosów';
const product = 'Regenerująca odżywka do włosów farbowanych z olejem arganowym';
const day = todayIn();
const visit = {
  appointmentId: 'visit',
  time: '09:00',
  customerName: null,
  serviceName: service,
  staffName: 'Anna',
};
function notice(type: Notice['type'], data: Partial<Notice['data']>): Notice {
  return {
    id: type,
    type,
    organizationId: 'org',
    appointmentId: type === 'appointment.booked' ? 'visit' : null,
    read: false,
    createdAt: `${day}T08:00:00Z`,
    data: { locationId: 'loc', date: day, time: '09:00', ...data },
  };
}

const switches = {
  morningSummary: true,
  unclosedVisits: true,
  awaitingApproval: false,
  lowStock: true,
  shopOrders: true,
  newReviews: true,
  syncFailure: true,
  monthlySummary: true,
  masterStatement: true,
  noShowRebookOffer: false,
};
const settings: StaffAlertSettings = {
  ...switches,
  awaitingApprovalHours: 2,
  tillDifferenceGrosze: 500,
  version: 1,
};

for (const locale of ['pl', 'ru'] as const) {
  const t = { pl, ru }[locale];
  const n = t.notifications;
  const words = alertSettingsWords[locale];
  for (const width of [320, 390]) {
    for (const role of ['owner', 'staff'] as const) {
      test.describe(`${locale} ${width}px / 130% / ${role}`, () => {
        test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
        test.beforeEach(async ({ page }) => {
          await installAuditSession(page, role);
        });

        async function openInbox(page: Page, notices: Notice[]) {
          await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: notices }));
          await page.goto(preview());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await page.getByRole('button', { name: n.open, exact: true }).click();
          const list = page.getByRole('list', { name: n.title });
          await enlargeText(list.getByRole('heading', { name: n.title }), width);

          return list;
        }
        test('empty inbox and role-specific settings', async ({ page }) => {
          await page.route('**' + auditBase + '/staff-alert-settings', (route) =>
            route.fulfill({ json: settings }),
          );
          const list = await openInbox(page, []);
          const status = list.getByRole('status');
          await expect(status).toHaveText(n.empty);
          await expectAuditTextFits(status);
          const toggle = list.getByRole('button', { name: words.title, exact: true });
          if (role === 'staff') {
            await expect(toggle).toHaveCount(0);
            return;
          }
          await expectAuditTextFits(toggle);
          await toggle.click();
          for (const key of Object.keys(switches) as (keyof typeof switches)[]) {
            const control = list.getByRole('switch', { name: words[key], exact: true });
            await expect(control).toBeChecked({ checked: switches[key] });
            await expectAuditTextFits(control);
            const box = await control.boundingBox();
            expect(box!.height).toBeGreaterThanOrEqual(44);
            expect(box!.width).toBeGreaterThanOrEqual(44);
          }
          const morning = list.getByRole('switch', {
            name: words.morningSummary,
            exact: true,
          });
          await morning.click();
          await expect(morning).not.toBeChecked();
        });
        test('visit and alert cards wrap long names', async ({ page }) => {
          const summaryTitle = role === 'staff' ? n.alerts.mine : n.alerts.morning;
          const notices = [
            notice('appointment.booked', { serviceName: service, by: 'client' }),
            notice('summary.morning', {
              staffName: role === 'staff' ? 'Anna' : undefined,
              summary: {
                visits: 3,
                byStaff: [{ staffName: 'Anna', visits: 3 }],
                newClients: 0,
                wishes: [],
              },
            }),
            notice('shop.low_stock', { productName: product, stock: 1, threshold: 4 }),
            notice('visits.unclosed', { visits: [visit] }),
          ];
          await page.route('**/v1/me/notifications/open-visits?*', (route) =>
            route.fulfill({
              json: {
                total: 1,
                days: [{ date: day, count: 1 }],
                visits: [{ ...visit, date: day }],
              } satisfies OpenVisits,
            }),
          );
          const list = await openInbox(page, notices);
          await expect(list.getByRole('listitem')).toHaveCount(3);
          for (const [title, detail] of [
            [n.kind.booked, service],
            [summaryTitle, n.alerts.visitsCount.replace('{n}', '3')],
            [n.alerts.lowStock, product],
          ] as const) {
            const row = list.getByRole('listitem').filter({ hasText: title });
            const body = row.getByText(detail, { exact: false });
            await expect(row.getByRole('button')).toHaveAccessibleName(new RegExp(detail));
            await expect(row.getByRole('button')).not.toHaveAccessibleName(/undefined/i);
            await expectAuditTextFits(row);
            if (detail === service || detail === product) {
              const lines = await body.evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
              });
              expect(lines).toBeGreaterThan(1);
            }
          }
          await expect(list).not.toContainText(/undefined/i);
          // The visit not closed is the card above the news; its row wraps on the next screen.
          const card = list.getByTestId('open-visits');
          await expect(card).toContainText(n.openVisits.count.one.replace('{n}', '1'));
          await expectAuditTextFits(card);
          await card.getByRole('button', { name: n.openVisits.title }).click();
          await enlargeText(page.getByRole('heading', { name: n.openVisits.title }), width);
          const row = page.getByRole('listitem').getByRole('button');
          await expectAuditTextFits(row);
          await row.click();
          await expect(row).toHaveAccessibleName(
            ['09:00', t.day.walkIn, service, ...(role === 'staff' ? [] : ['Anna'])].join(', '),
          );
          await expectAuditTextFits(row);
        });
      });
    }
  }
}
