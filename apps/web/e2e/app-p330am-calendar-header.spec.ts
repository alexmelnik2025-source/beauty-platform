import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';

const preview = useAuditPreview();
const longName = 'Aleksandra Katarzyna Kowalska-Wróblewska';
const words = pl.navigation;

test.use({ locale: 'pl', viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });

for (const role of ['owner', 'staff'] as const) {
  test(role + ' can switch calendars at 320px with 200% text', async ({ page }) => {
    await installAuditSession(page, role, { viewAllAppointments: true });
    const team = ['Anna', longName].map((displayName, i) => ({
      id: 's' + i,
      displayName,
      userId: i === 0 ? 'user' : null,
      active: true,
      locationId: 'loc',
      sortOrder: i,
      serviceIds: [],
    }));
    await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: team }));
    await page.route('**' + auditBase + '/calendar?**', (r) => {
      const date = new URL(r.request().url()).searchParams.get('from');
      return r.fulfill({
        json: {
          from: date,
          to: date,
          staff: team.map((person) => ({
            ...person,
            days: [{ date, intervals: [{ start: '09:00', end: '16:00' }] }],
          })),
          appointments: [],
          blocks: [],
          timeOff: [],
          location: { timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
        },
      });
    });
    await page.goto(preview());
    const header = page.getByTestId('calendar-header');
    const title = header.getByTestId('calendar-date').getByText(/⌄/);
    await expect(title).toBeVisible();
    const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const before = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(before * 2, 1);
    await expectAuditTextFits(header);
    const filter = page.getByTestId('calendar-filter');
    if (role === 'owner') {
      const last = filter.getByRole('button', {
        name: words.specialist + ': ' + longName,
        exact: true,
      });
      await last.click();
      await expect(last).toHaveAttribute('aria-pressed', 'true');
      await expect(last).toBeInViewport({ ratio: 0.99 });
      await expectAuditTextFits(last);
      await expect(page.getByTestId('calendar-column-s0')).toHaveCount(0);
      await filter.getByRole('button', { name: words.specialist + ': ' + words.allStaff }).click();
      await expect(page.getByTestId('calendar-column-s0')).toBeVisible();
    } else {
      await expect(filter).toHaveCount(0);
      const scope = page.getByTestId('calendar-scope');
      await expectAuditTextFits(scope);
      await scope.click();
      const sheet = page.getByTestId('calendar-scope-sheet');
      await expect(sheet.getByRole('radio', { name: words.allStaff })).toBeChecked();
      await sheet.getByRole('radio', { name: words.myCalendar }).click();
      await expect(scope).toHaveAccessibleName(words.calendar + ': ' + words.myCalendar);
      await expectAuditTextFits(scope);
      await expect(page.getByTestId('calendar-column-s1')).toHaveCount(0);
    }
  });
}

test('a late empty calendar response keeps the clients tab active', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const pending = page.waitForRequest('**' + auditBase + '/calendar?**');
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**' + auditBase + '/calendar?**', async (route) => {
    await ready;
    await route.fallback();
  });
  await page.goto(preview());
  const request = await pending;
  const clients = page.getByRole('tab', { name: pl.clients.open, exact: true });
  await clients.click();
  await expect(clients).toHaveAttribute('aria-selected', 'true');
  release();
  await request.response();
  await expect(page.getByTestId('calendar-header')).toBeHidden();
  await expect(clients).toHaveAttribute('aria-selected', 'true');
});
