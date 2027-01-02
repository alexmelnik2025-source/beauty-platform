import { expect, test, type Page } from '@playwright/test';
import type { DayReport } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { refreshCalendarDay } from './calendar-day-navigation';
import {
  forManager,
  forSpecialist,
  personOf,
  pictureDay,
  salonDay,
  visitsOf,
} from './day-report-fixture';
import { openWeek } from './calendar-panel';

/**
 * "Итог дня" (approved pictures 26.12.2026): the salon → the specialists → one of them or the sales
 * without a specialist. DAY_SHOTS=<folder> saves the screenshots shown to the owner.
 */
const preview = useAuditPreview();
const date = '2026-12-26';
const shots = process.env.DAY_SHOTS;
type Role = Parameters<typeof installAuditSession>[1];

async function openDay(
  page: Page,
  report: DayReport,
  { role = 'owner' as Role, locale = 'ru', now = date + 'T21:00:00Z' } = {},
) {
  const served = { report, status: 200 };
  await page.clock.setFixedTime(new Date(now));
  await installAuditSession(page, role, role === 'staff' ? { viewOwnEarnings: true } : {});
  await page.addInitScript(
    (value) => localStorage.setItem('beauty.business.locale', value),
    locale,
  );
  await page.route('**' + auditBase + '/reports/day-report?*', (route) => {
    // The server answers for the day that was asked.
    const asked = new URL(route.request().url()).searchParams.get('date')!;
    const { net } = served.report;
    return route.fulfill({
      status: served.status,
      json: { ...served.report, date: asked, net: net && { ...net, date: asked } },
    });
  });
  await page.route('**' + auditBase + '/reports/settlement?*', (route) =>
    route.fulfill({
      json: {
        date: new URL(route.request().url()).searchParams.get('date'),
        scope: role === 'staff' ? 'own' : 'location',
        controlled: true,
        countCash: true,
        servicesGrosze: 0,
        productsGrosze: 0,
        staff: [],
      },
    }),
  );
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  await expect(page.getByTestId('day-summary-screen')).toBeVisible();
  return served;
}
const plain = (text: string) =>
  text
    .replace(/\u200b/g, '')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\n+/g, ' | ');
const textOf = async (page: Page, testId: string) =>
  plain(await page.getByTestId(testId).innerText());
async function shoot(page: Page, name: string) {
  if (!shots) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${shots}/${name}.png` });
}
/** Nothing is cut off and nothing hangs over the edge of the phone. */
async function fits(page: Page, testId: string) {
  const screen = page.getByTestId(testId + '-screen');
  await expect(screen).toBeVisible();
  const { wide, width } = await screen.evaluate((element) => ({
    wide: [...element.querySelectorAll('*')].filter((child) => {
      const box = child.getBoundingClientRect();
      return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1);
    }).length,
    width: document.documentElement.scrollWidth - innerWidth,
  }));
  expect({ wide, width }).toEqual({ wide: 0, width: 0 });
  await expectAuditTextFits(screen);
}
const phone = (width: number) => ({
  viewport: { width, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'ru-RU',
});

test.describe('390 px', () => {
  test.use(phone(390));

  test('the salon, its specialists, one of them and the sales, each one step from another', async ({
    page,
  }) => {
    const report = pictureDay(date);
    await openDay(page, report);
    const top = page.getByTestId('day-top');
    await expect(page.getByRole('heading', { name: 'Итог дня, ' })).toHaveText('26 декабря');
    expect(await textOf(page, 'day-top')).toContain('Выручка');
    expect(await textOf(page, 'day-top')).toMatch(/Чистыми салону.*31 \| клиент \| 40 \| услуг$/);
    // Under the card: how it was paid and what is taken from it, neither total for a second time.
    const all = await textOf(page, 'day-money');
    expect(all.match(/Выручка/g)).toHaveLength(1);
    expect(all.match(/Чистыми салону/g)).toHaveLength(1);
    expect(all).toMatch(/Наличные \| .* \| Карта \| .* \| BLIK \| .* \| VAT/);
    expect(all).toMatch(/VAT \| − .* \| Мастерам \| − .* \| Закупка товаров \| − 140 zł/);
    expect(all).toMatch(/Услуги \| чистыми \| .* \| Товары \| чистыми/);
    await expect(page.getByText('Demo 100')).toBeHidden();
    await expect(
      page.getByRole('button', { name: DICTIONARIES.ru.day.tillClose, exact: true }),
    ).toBeInViewport();
    await shoot(page, 'day-1');

    await top.click();
    expect(await textOf(page, 'day-team-screen')).toContain('Мастера | 31 клиент · 40 услуг');
    const ilian = page.getByTestId('day-staff-ilian');
    expect(plain(await ilian.innerText())).toContain('Ilian | 9 клиентов · 13 услуг | ✓ рассчитал');
    await expect(page.getByTestId('day-staff-nazar')).toContainText('✕ не рассчитал');
    expect(await textOf(page, 'day-sale-card')).toBe(
      'Продажа | 3 товара в салоне | › | Выручка | 310 zł | Закупка | 140 zł | Салону | 112,03 zł',
    );
    await shoot(page, 'day-2');

    await ilian.click();
    const person = await textOf(page, 'day-person-screen');
    expect(person).toContain('9 клиентов · 13 услуг · ✓ рассчитал в 00:38');
    expect(person).toMatch(/VAT \| − .* \| Мастеру, 50% \| − 510 zł \| Чистыми салону/);
    expect(person).toContain('Чаевые | 40 zł');
    expect(person).toContain('Сдача 50 zł завтра');
    expect(person).toContain('10:00 | Adam Demo 1 | Стрижка | 120 zł');
    await shoot(page, 'day-3');

    await page.getByTestId('day-person-back').click();
    await page.getByTestId('day-sale-card').click();
    const sale = await textOf(page, 'day-sale-screen');
    expect(sale).toContain('Продажа | 3 товара · 26 декабря | Выручка | 310 zł');
    expect(sale).toMatch(/VAT \| − 57,97 zł \| Закупка \| − 140 zł \| Чистыми салону \| 112,03 zł/);
    expect(sale).toContain('12:15 | Масло для бороды | Покупатель с улицы | 90 zł | Наличные');
    expect(sale).toContain('14:40 | Матовая паста | Ewa Demo 9 | 120 zł | Карта');
    expect(sale).toContain('17:05 | Шампунь | Забрал заказ из приложения | 100 zł | BLIK');
    expect(sale).toContain('Товары, которые продал мастер, стоят у самого мастера.');
    await shoot(page, 'day-4');
    await page.getByTestId('day-sale-back').click();
    await page.getByTestId('day-team-back').click();
    await expect(top).toBeVisible();
    await page.getByTestId('day-summary-back').click();
    await expect(page.getByTestId('day-summary-screen')).toHaveCount(0);
  });

  test('a visit opened from the list returns to the same place', async ({ page }) => {
    await openDay(page, pictureDay(date));
    await page.getByTestId('day-top').click();
    await page.getByTestId('day-staff-nazar').click();
    const scroll = page.getByTestId('day-person-scroll');
    await scroll.evaluate((element) => (element.scrollTop = 420));
    const place = await scroll.evaluate((element) => element.scrollTop);
    expect(place).toBeGreaterThan(100);
    const read = page.waitForRequest('**' + auditBase + '/appointments/nazar-14');
    await scroll.getByRole('button').filter({ hasText: /Demo/ }).last().click();
    await read;
    await expect(page.getByTestId('day-person-screen')).toBeHidden();
    await page
      .getByRole('button', { name: DICTIONARIES.ru.visit.back })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page.getByTestId('day-person-screen')).toBeVisible();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  });

  test('a specialist reads their own day and nothing of the salon', async ({ page }) => {
    await openDay(page, forSpecialist(pictureDay(date), 'ilian'), { role: 'staff' });
    await expect(page.getByTestId('day-summary-screen')).toContainText('510');
    const text = await textOf(page, 'day-summary-screen');
    expect(text).toContain('26 декабря | 9 клиентов · 13 услуг · ✓ рассчитал в 00:38 | Выручка');
    // Their own pay is an income, not a deduction.
    expect(text).toContain('Мастеру, 50% | 510 zł');
    expect(text).toContain('К выплате | 550 zł');
    expect(text).toContain('10:00 | Adam Demo 1');
    expect(text).not.toMatch(/алону|VAT|Закупка|Alexandr|Nazar|Продажа/);
    await expect(page.getByTestId('day-top')).toHaveCount(0);
    await shoot(page, 'day-5');
  });

  test('a manager sees no VAT, purchase costs or net; nobody settles and nothing was sold', async ({
    page,
  }) => {
    const staff = pictureDay(date).staff.map((person) => ({
      ...person,
      settled: null,
      settledAt: null,
    }));
    await openDay(page, forManager(salonDay(date, staff, [])), { role: 'manager' });
    const text = await textOf(page, 'day-money');
    expect(text).toContain('Остаётся салону');
    expect(text).not.toMatch(/Чистыми|VAT|Закупка/);
    await page.getByTestId('day-top').click();
    const team = await textOf(page, 'day-team-screen');
    expect(team).not.toMatch(/рассчитал|Без мастера|Продажа/);
    await page.getByTestId('day-staff-ilian').click();
    expect(await textOf(page, 'day-person-screen')).not.toMatch(/Чистыми|VAT|Закупка/);
  });

  test('steps show the amount without a percent, unpaid visits are named', async ({ page }) => {
    const report = pictureDay(date);
    const ilian = report.staff[1]!;
    report.staff[1] = {
      ...ilian,
      servicePercent: null,
      productCommissionGrosze: 1000,
      commissionGrosze: ilian.commissionGrosze + 1000,
      netGrosze: ilian.netGrosze! - 1000 - 0,
      productsWithoutCost: 1,
      rows: [{ ...ilian.rows[0]!, paid: false, methods: [] }, ...ilian.rows.slice(1)],
    };
    await openDay(page, report);
    await page.getByTestId('day-top').click();
    await page.getByTestId('day-staff-ilian').click();
    const text = await textOf(page, 'day-person-screen');
    expect(text).toContain('Мастеру | − 520 zł | С услуг | 510 zł | С товаров, 10% | 10 zł');
    expect(text).toContain('не указана');
    expect(text).toContain('Adam Demo 1 | Стрижка | 120 zł | Не оплачено');
  });

  test('a failed refresh keeps the figures and offers another try', async ({ page }) => {
    const served = await openDay(page, pictureDay(date));
    const money = page.getByTestId('day-money');
    const top = page.getByTestId('day-top');
    await expect(top).toContainText('3780');
    served.status = 500;
    await refreshCalendarDay(page);
    await expect(money.getByRole('alert')).toBeVisible();
    await expect(top).toContainText('3780');
    served.status = 200;
    served.report = salonDay(date, served.report.staff, []);
    const { retry, day } = DICTIONARIES.ru;
    await money.getByRole('button', { name: `${retry} · ${day.summary}` }).click();
    await expect(top).toContainText('3470');
    await expect(money.getByRole('alert')).toHaveCount(0);
  });

  test('a past day has no free windows, today keeps them', async ({ page }) => {
    await openDay(page, pictureDay(date), { now: date + 'T12:00:00Z' });
    await expect(page.getByTestId('day-top')).toBeVisible();
    const windows = page.getByText(DICTIONARIES.ru.day.windowsToday).filter({ visible: true });
    await expect(windows).toBeVisible();
    await page.getByTestId('day-summary-back').click();
    await openWeek(page);
    await page.getByTestId('day-2026-12-25').click();
    await page.getByTestId('calendar-summary-action').click();
    await expect(page.getByTestId('day-top')).toBeVisible();
    await expect(windows).toHaveCount(0);
  });
});

for (const width of [320, 390])
  for (const large of [false, true])
    test.describe(`${width} px, ${large ? '200%' : '100%'} text`, () => {
      test.use(phone(width));
      test('six specialists and forty clients stay readable', async ({ page }) => {
        const names = [
          'Aleksandra Wiśniewska-Kowalczyk',
          'Ilian',
          'Nazar',
          'Ola',
          'Wiktoria Brzęczyszczykiewicz',
          'Jan',
        ];
        const clients = [8, 7, 7, 6, 6, 6];
        const report = salonDay(
          date,
          names.map((name, n) =>
            personOf(
              'p' + n,
              name,
              visitsOf('p' + n, n * 100, clients[n]!, 2),
              n % 2 ? '20:00' : null,
            ),
          ),
        );
        expect(report).toMatchObject({ clients: 40, services: 52 });
        await openDay(page, report);
        if (large) {
          // Chromium scales phone text for real, new screens included.
          const label = page.getByTestId('day-top').getByText('Чистыми салону');
          const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
          expect(await size()).toBeCloseTo(before * 2, 0);
        }
        await fits(page, 'day-summary');
        await page.getByTestId('day-top').click();
        await expect(page.getByTestId(/^day-staff-/)).toHaveCount(6);
        await fits(page, 'day-team');
        await page.getByTestId('day-staff-p4').click();
        await fits(page, 'day-person');
        await page.getByTestId('day-person-back').click();
        await page.getByTestId('day-sale-card').click();
        await fits(page, 'day-sale');
      });
    });
