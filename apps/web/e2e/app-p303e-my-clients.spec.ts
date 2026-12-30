import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.ru;
test.use({ viewport: { width: 320, height: 640 }, isMobile: true, locale: 'ru' });

async function doubleText(sample: Locator) {
  await expect(sample).toBeVisible();
  const scale = await sample.evaluate((element) => {
    const size = () => parseFloat(getComputedStyle(element).fontSize);
    const before = size();
    const style = document.createElement('style');
    style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
    document.head.append(style);
    return size() / before;
  });
  expect(scale).toBeCloseTo(2);
}

async function target(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
}

test('my clients at 200%: labelled search, long row and no matches', async ({ page }) => {
  await installAuditSession(page, 'staff');
  await page.route(`**${auditBase}/waitlist/mine`, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route(`**${auditBase}/my-clients?*`, (route) => {
    const items = new URL(route.request().url()).searchParams.has('search')
      ? []
      : [
          {
            id: 'one',
            name: 'Александра Константинопольская',
            visits: 21,
            lastVisitAt: '2025-09-20T10:00:00Z',
          },
        ];
    return route.fulfill({ json: { items, total: items.length } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.mySpace.myClients, exact: true }).click();
  const heading = page.getByRole('heading', { name: t.mySpace.myClients, exact: true });
  await doubleText(heading);
  await expectAuditTextFits(heading);
  const search = page.getByRole('textbox', { name: t.mySpace.clientName });
  await target(search);
  await target(
    page.getByRole('button', { name: /^Александра Константинопольская, 21 визит, последний/ }),
  );
  await search.fill('Анна');
  await expectAuditTextFits(page.getByText(t.mySpace.nobody, { exact: true }));
});

test('public hours at 200%: labelled summary and details', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-26T09:00:00Z'));
  await page.route(`**${auditBase}`, (route) =>
    route.fulfill({
      json: {
        id: 'loc',
        organizationId: 'org',
        slug: 'studio-dr',
        timezone: 'Europe/Warsaw',
        onlineBookingEnabled: true,
      },
    }),
  );
  await page.route('**/v1/public/locations/studio-dr', (route) =>
    route.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        openingHours: [],
        todayHours: { date: '2026-12-26', intervals: [] },
      },
    }),
  );
  await page.goto(url());
  await page.getByTestId('calendar-summary-action').click();
  const card = page.getByTestId('clients-now');
  const title = card.getByRole('heading', { name: t.clientsNow.label });
  await doubleText(title);
  await expect(title).toHaveAccessibleDescription(t.clientsNow.closedNow);
  await expectAuditTextFits(title);
  const more = card.getByRole('button', { name: `${t.navigation.more}: ${t.clientsNow.label}` });
  await target(more);
  await more.click();
  await expectAuditTextFits(card.getByText(t.clientsNow.closedToday));
  await expectAuditTextFits(card.getByText(t.clientsNow.hint));
});
