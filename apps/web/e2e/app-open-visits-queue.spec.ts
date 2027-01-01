import { expect, test, type Page } from '@playwright/test';
import type { OpenVisits } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { openVisitsWords } from '../../mobile-business/src/screens/openVisitsWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const shots = process.env.REPS_SHOTS;
type Visit = OpenVisits['visits'][number] & { status: string; auto?: boolean };

const day = '2026-12-14';
const make = (id: string, time: string, client: string, staffName: string): Visit => ({
  appointmentId: id,
  date: day,
  time,
  customerName: client,
  serviceName: 'Strzyżenie krótkie',
  staffName,
  status: 'confirmed',
});
const salonVisits = () => [
  { ...make('x', '12:00', 'Ewa Demo', 'Ilya'), date: '2026-12-24' },
  make('a', '10:00', 'Ola Demo', 'Ilian'),
  make('b', '10:00', 'Nina Demo', 'Alexandr'),
  make('c', '11:00', 'Jan Demo', 'Ilian'),
  make('d', '12:00', 'Kamil Demo', 'Ilian'),
];

async function openDays(
  page: Page,
  visits: Visit[],
  { role = 'owner', locale = 'ru' }: { role?: 'owner' | 'staff'; locale?: 'ru' | 'pl' } = {},
) {
  const t = DICTIONARIES[locale];
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installAuditSession(page, role);
  const writes: string[] = [];
  const paid = new Set<string>();
  const closed = new Set<string>();
  const detail = (v: Visit) => ({
    id: v.appointmentId,
    version: 1,
    date: v.date,
    time: v.time,
    start: `${v.date}T09:00:00Z`,
    end: `${v.date}T09:40:00Z`,
    status: v.status,
    autoCompletedAt: v.auto ? `${v.date}T22:00:00Z` : null,
    durationMinutes: 40,
    service: { id: 'svc', name: v.serviceName },
    staff: { id: 'staff', displayName: v.staffName },
    customer: { id: 'client', name: v.customerName },
    priceGrosze: 10000,
    tipGrosze: 0,
    productsGrosze: 0,
    paidAt: paid.has(v.appointmentId) ? '2027-01-01T12:00:00Z' : null,
  });
  await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/v1/me/notifications/open-visits?*', (route) => {
    const open = visits.filter((v) => !closed.has(v.appointmentId));
    return route.fulfill({
      json: {
        total: open.length,
        days: [...new Set(open.map((v) => v.date))].map((date) => ({
          date,
          count: open.filter((v) => v.date === date).length,
        })),
        visits: open,
      } satisfies OpenVisits,
    });
  });
  const find = (path: string) =>
    visits.find((v) => new URL(path).pathname.includes(`/appointments/${v.appointmentId}`))!;
  await page.route('**' + auditBase + '/appointments/*', (route) =>
    route.fulfill({ json: detail(find(route.request().url())) }),
  );
  await page.route('**' + auditBase + '/appointments/*/*', async (route) => {
    const request = route.request();
    const visit = find(request.url());
    const action = new URL(request.url()).pathname.split('/').pop()!;
    if (request.method() === 'GET')
      return route.fulfill({
        json:
          action === 'product-sales'
            ? { sales: [], totalGrosze: 0, products: [] }
            : { items: [], payments: [], sales: [] },
      });
    const body = request.postDataJSON() as { status?: string };
    if (action === 'status') {
      visit.status = body.status!;
      if (body.status === 'no_show') closed.add(visit.appointmentId);
      writes.push(`${visit.appointmentId}:${body.status}`);
    } else {
      paid.add(visit.appointmentId);
      closed.add(visit.appointmentId);
      writes.push(`${visit.appointmentId}:paid`);
    }
    return route.fulfill({ json: detail(visit) });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.notifications.open, exact: true }).click();
  await page.getByRole('button', { name: t.notifications.openVisits.title, exact: true }).click();
  return writes;
}

for (const width of [320, 390]) {
  test.describe(`${width}px`, () => {
    test.use({
      viewport: { width, height: width === 320 ? 640 : 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      locale: 'ru-RU',
    });
    test('a day, then its visits one after another: paid, not come, and back to the days', async ({
      page,
    }) => {
      const t = DICTIONARIES.ru;
      const w = openVisitsWords.ru;
      const shot = (name: string) =>
        shots ? page.screenshot({ path: `${shots}/visits-${name}-${width}.png` }) : undefined;
      const writes = await openDays(page, salonVisits());
      const rows = page.getByRole('listitem').getByRole('button');
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText('Четверг · Ilya');
      await expect(rows.nth(1)).toContainText('Понедельник · 2 мастера');
      await expectAuditTextFits(page.getByTestId('open-visits-list'));
      await shot('1-days');

      await rows.nth(1).click();
      await expect(page.getByRole('heading', { name: '14 декабря' })).toBeVisible();
      await expect(rows).toHaveCount(4);
      await shot('2-day');
      await page.getByRole('radio', { name: 'Ilian 3' }).click();
      await expect(rows).toHaveCount(3);
      expect(writes).toEqual([]);
      const start = page.getByRole('button', { name: w.queue, exact: true });
      await expect(start).toBeInViewport({ ratio: 1 });
      await start.click();

      const step = page.getByTestId('open-visits-step');
      const settle = page.getByRole('button', { name: new RegExp(` · ${t.checkout.settle}$`) });
      const missed = page.getByRole('button', { name: t.accounting.cameNot, exact: true });
      await expect(step).toHaveText('Визит 1 из 3');
      await expect(page.getByText('Ilian · 10:00')).toBeVisible();
      await expect(page.getByText('10:00 · Ola Demo', { exact: true })).toBeVisible();
      await expectAuditTextFits(step);
      await shot('3-queue');
      await page.getByRole('button', { name: t.visit.paymentMethods.cash, exact: true }).click();
      await settle.click();

      await expect(step).toHaveText('Визит 2 из 3');
      await expect(page.getByText('Ilian · 11:00')).toBeVisible();
      await missed.scrollIntoViewIfNeeded();
      await shot('4-no-show');
      await missed.click();

      await expect(step).toHaveText('Визит 3 из 3');
      await expect(page.getByText('Ilian · 12:00')).toBeVisible();
      // Nothing is settled by itself: each visit was closed by its own press.
      expect(writes.filter((write) => !write.endsWith(':completed'))).toEqual([
        'a:paid',
        'c:no_show',
      ]);
      // Left in the middle: the rest stays on the day.
      await page.getByRole('button', { name: '‹ 14 декабря', exact: true }).click();
      await expect(page.getByText('Осталось рассчитать 1 визит.')).toBeVisible();
      await page.getByRole('radio', { name: 'Все 2' }).click();
      await start.click();
      await expect(step).toHaveText('Визит 1 из 2');
      await expect(page.getByText('Alexandr · 10:00')).toBeVisible();
      await missed.click();
      await expect(step).toHaveText('Визит 2 из 2');
      await missed.click();
      // The day is closed, so it is gone from the days.
      await expect(
        page.getByRole('heading', { name: t.notifications.openVisits.title }),
      ).toBeVisible();
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('24 декабря');
    });
  });
}

test.describe('a specialist', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, locale: 'pl-PL' });
  test('sees only their own visits; a finished one is corrected by the owner', async ({ page }) => {
    const t = DICTIONARIES.pl;
    const visits = salonVisits().filter((v) => v.staffName === 'Ilian');
    visits[0] = { ...visits[0]!, status: 'completed', auto: true };
    await openDays(page, visits, { role: 'staff', locale: 'pl' });
    const rows = page.getByRole('listitem').getByRole('button');
    await expect(rows).toHaveAccessibleName('14 grudnia, Poniedziałek, Niezamknięte 3 wizyty');
    await rows.click();
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByText('Ilian')).toHaveCount(0);
    await page.getByRole('button', { name: openVisitsWords.pl.queue, exact: true }).click();
    await expect(page.getByTestId('open-visits-step')).toHaveText('Wizyta 1 z 3');
    await expect(page.getByText(t.accounting.noShowHint)).toBeVisible();
    await expect(page.getByRole('button', { name: t.accounting.cameNot, exact: true })).toHaveCount(
      0,
    );
  });
});
