import { openBusinessMenu } from './mobile-app';
import { todayIn } from '../../mobile-business/src/day';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, url());
  const sample = tab(page, pl.navigation.calendar).getByText(pl.navigation.calendar);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
});
test.afterEach(async ({ page }) => {
  expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([
    320, 320,
  ]);
});

const longName = 'KoloryzacjaWielowymiarowaZModelowaniem';
async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
}
// A multiline label can fit the bounding box but cross a rounded button corner.
async function fitsChip(chip: Locator) {
  await fits(chip);
  const inside = await chip.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const radius = Math.min(
      parseFloat(getComputedStyle(element).borderTopLeftRadius),
      box.width / 2,
      box.height / 2,
    );
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        const dx = Math.max(0, radius - Math.min(line.left - box.left, box.right - line.right));
        const dy = Math.max(0, radius - Math.min(line.top - box.top, box.bottom - line.bottom));
        if (Math.hypot(dx, dy) > radius + 1) return false;
      }
    }
    return true;
  });
  expect(inside).toBe(true);
}

test('message summary and reminder choices', async ({ page }) => {
  const m = pl.messages;
  await page.route('**' + auditBase + '/notification-preview', (route) =>
    route.fulfill({ json: { subject: 'Wizyta', text: longName } }),
  );
  await openBusinessMenu(page, m.open);
  await fits(button(page, m.hold + ' — ' + m.everyone));
  const row = button(page, m.daysReminder + ' — 3 dni przed');
  await fits(row);
  await row.click();
  await fits(page.getByText(longName, { exact: true }));
  await fits(button(page, '7'));
  await button(page, '7').click();
  await fits(button(page, m.save));
  await button(page, pl.visit.close).click();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
});

test('morning notice opens a readable day', async ({ page }) => {
  const date = todayIn(); // The plan of a day is news on that day only.
  const n = pl.notifications;
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({
      json: [
        {
          id: 'summary',
          organizationId: 'org',
          type: 'summary.morning',
          read: true,
          data: { locationId: 'loc', date, summary: { visits: 1 } },
        },
      ],
    }),
  );
  await page.route('**' + auditBase + '/calendar?from=' + date + '&to=' + date, (route) =>
    route.fulfill({
      json: {
        location: { timezone: 'UTC' },
        appointments: [
          {
            id: 'one',
            date,
            time: '10:00',
            start: date + 'T10:00Z',
            end: date + 'T11:00Z',
            service: { name: longName },
            customer: { name: 'Eva' },
          },
        ],
      },
    }),
  );
  await openBusinessMenu(page, n.open);
  const summary = page.getByRole('button', { name: new RegExp(n.alerts.morning) });
  await fits(page.getByRole('heading', { name: n.title, exact: true }));
  await fits(summary);
  await summary.click();
  await fits(page.getByRole('button', { name: /Eva/ }));
  await button(page, n.back).click();
  await expect(summary).toBeVisible();
});

test('history entry and help', async ({ page }) => {
  const h = pl.history;
  await page.route('**/v1/organizations/org/audit-log*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'one',
            action: 'service.created',
            entityName: longName,
            actor: { name: 'Anna' },
            at: '2026-12-15T10:00:00Z',
          },
        ],
        next: null,
      },
    }),
  );
  await openBusinessMenu(page, h.open);
  await fits(page.getByRole('listitem', { name: new RegExp(longName) }));
  await button(page, pl.navigation.more + ': ' + h.title).click();
  await expectAuditTextFits(page.getByText(h.hint));
});

test('review text and reply', async ({ page }) => {
  const r = pl.reviews;
  await page.route('**' + auditBase + '/reviews', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'one',
            rating: 5,
            text: longName,
            reply: null,
            staffName: 'Jan',
            customerName: 'Anna',
            serviceName: 'Broda',
            visitStartAt: '2026-12-01T10:00:00Z',
          },
        ],
        count: 1,
        average: 5,
        stars: [0, 0, 0, 0, 1],
        unanswered: 1,
        staff: [],
        services: [
          { serviceId: 'one', name: longName, count: 1, average: 5 },
          { serviceId: 'two', name: 'Broda', count: 1, average: 5 },
        ],
        enabled: false,
        nextBefore: null,
      },
    }),
  );
  await page.route('**' + auditBase + '/review-settings', (route) =>
    route.fulfill({ json: { enabled: false, version: 1, requestHours: 24 } }),
  );
  await openBusinessMenu(page, r.open);
  await button(page, r.options).click();
  await fitsChip(page.getByRole('button', { name: new RegExp(longName) }));
  await button(page, r.options).click();
  await fits(page.getByText(longName, { exact: true }));
  await fits(button(page, r.reply));
  await button(page, r.reply).click();
  await page.getByRole('textbox').fill('Dziękujemy!');
  await fits(page.getByText(r.replyHint));
});

test('booking links and staff QR', async ({ page }) => {
  await page.route('**' + auditBase + '/staff', (route) =>
    route.fulfill({ json: [{ id: 'gi', displayName: longName, active: true }] }),
  );
  await openBusinessMenu(page, pl.bookingLink.open);
  await button(page, pl.navigation.more).click();
  await fitsChip(button(page, longName));
  await button(page, longName).click();
  await fits(page.getByTestId('staff-qr'));
  await fits(page.getByText(longName, { exact: true }).last());
  await expectAuditTextFits(page.getByLabel(pl.bookingLink.embedTitle, { exact: true }));
});
