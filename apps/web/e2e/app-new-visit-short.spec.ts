import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chosenTime, openDetails, openNewClient, openOtherTime } from './new-visit';

const url = useAuditPreview();
const base = '**' + auditBase;
const date = '2026-12-15';
const people = ['Ilian', 'Alexandr', 'Ilya', 'Nazar'];
const names: [string, number, number][] = [
  ['Strzyżenie krótkie', 60, 120],
  ['Broda', 40, 100],
  ['Włosy i broda', 80, 200],
  ['Strzyżenie długie', 45, 90],
  ['Cieniowanie boków', 45, 100],
  ['Koloryzacja', 45, 110],
  ['Golenie brzytwą', 45, 120],
  ['Trymer', 15, 30],
  ['Depilacja', 15, 40],
];
const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

async function session(page: Page, count: number, visits: object[] = [], outside = true) {
  await page.clock.setFixedTime(new Date(date + 'T11:10:00Z'));
  await installAuditSession(page, 'owner', { bookOutsideHours: outside });
  const services = names.slice(0, count).map(([name, durationMinutes, price], i) => ({
    id: 's' + i,
    name,
    durationMinutes,
    priceGrosze: price * 100,
    active: true,
    sortOrder: i,
    staffIds: people,
  }));
  const staff = people.map((name, i) => ({
    id: name,
    displayName: name,
    active: true,
    sortOrder: i,
    serviceIds: services.map((s) => s.id),
  }));
  await page.route(base + '/services', (r) => r.fulfill({ json: services }));
  await page.route(base + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route(base + '/calendar?*', (r) => {
    const day = new URL(r.request().url()).searchParams.get('from')!;
    return r.fulfill({
      json: {
        from: day,
        to: day,
        location: { id: 'loc', name: 'Studio', timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: staff.map((s) => ({
          ...s,
          days: [{ date: day, intervals: [{ start: '10:00', end: '19:00' }] }],
        })),
        timeOff: [],
        blocks: [],
        appointments: visits,
      },
    });
  });
  const asked: URLSearchParams[] = [];
  await page.route(base + '/availability?*', (r) => {
    const query = new URL(r.request().url()).searchParams;
    asked.push(query);
    const service = services.find((s) => s.id === query.get('serviceId'))!;
    const slots = [];
    for (let at = minute('13:00'); at + service.durationMinutes <= minute('19:00'); at += 15)
      slots.push({
        date: query.get('from'),
        time: clock(at),
        start: `${query.get('from')}T${clock(at)}:00+01:00`,
        staffIds: [query.get('staffId')],
      });
    return r.fulfill({
      json: { timezone: 'Europe/Warsaw', durationMinutes: service.durationMinutes, slots },
    });
  });
  await page.route('**/v1/organizations/org/customers?*', (r) => {
    const search = new URL(r.request().url()).searchParams.get('search')!;
    return r.fulfill({
      json: 'Anna Testowa'.startsWith(search)
        ? [{ id: 'anna', name: 'Anna Testowa', phone: '+48600100200', email: null }]
        : [],
    });
  });
  const writes: unknown[] = [];
  await page.route(base + '/appointments', (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: { id: 'saved', date } });
  });
  await page.goto(url());
  return { asked, writes };
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

/** Hold an empty place of the specialist's column and choose "New visit". */
async function hold(page: Page, person: string, time: string, visit: string) {
  const column = page.getByTestId('calendar-column-' + person);
  const place = column.getByTestId(/^free-/).last();
  await place.scrollIntoViewIfNeeded();
  const box = (await place.boundingBox())!;
  const from = (await place.getAttribute('data-testid'))!.slice('free-'.length);
  const y =
    box.y + (box.height * (minute(time) - minute(from) + 5)) / (minute('19:00') - minute(from));
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await button(page, visit).click();
}

async function shot(page: Page, name: string) {
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
}

test.describe('ru', () => {
  const t = DICTIONARIES.ru;
  const n = t.newVisit;
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: 'ru',
  });

  test('the calendar specialist, one line for each choice and one client field', async ({
    page,
  }) => {
    const { writes } = await session(page, 9);
    await page.getByTestId('calendar-filter').getByRole('button', { name: 'Ilian' }).click();
    await button(page, t.day.actions).click();
    await button(page, n.title).click();
    // Nine services: they can be searched, without accents too.
    const search = page.getByRole('textbox', { name: n.findService });
    await shot(page, '1-uslugi');
    await search.fill('zzz');
    await expect(page.getByText(n.noServiceFound, { exact: true })).toBeVisible();
    await search.fill('krotkie');
    await expect(button(page, /^Broda ·/)).toHaveCount(0);
    await button(page, /^Strzyżenie krótkie · 60 .* · 120 zł$/).click();
    await expect(page.getByText('✓ Ilian', { exact: true })).toBeVisible();
    await expect(button(page, '18:00')).toBeVisible();
    await shot(page, '2-vremya');
    await expect(page.getByRole('checkbox', { name: n.walkIn })).toHaveCount(0);
    await expect(button(page, n.beforeWork)).toHaveCount(0);
    await openOtherTime(page, n);
    await expect(page.getByRole('checkbox', { name: n.walkIn })).toBeVisible();
    await expect(button(page, n.beforeWork)).toBeVisible();
    await shot(page, '3-drugoe-vremya');
    await button(page, '15:00').click();
    await expect(chosenTime(page, n, '15:00')).toBeVisible();
    await expect(button(page, '15:15')).toHaveCount(0);
    await expect(page.getByRole('textbox')).toHaveCount(1);

    const client = page.getByRole('textbox', { name: n.search });
    await client.fill('Marek');
    await expect(page.getByText(n.noResults, { exact: true })).toBeVisible();
    await shot(page, '4-klient-ne-nayden');
    await button(page, n.addClient).click();
    await expect(page.getByRole('textbox')).toHaveCount(2);
    await expect(page.getByRole('textbox', { name: n.name })).toHaveValue('Marek');
    await expect(page.getByRole('textbox', { name: n.phone })).toBeFocused();
    await shot(page, '5-novyy-klient');
    await button(page, n.changeClient).click();
    await client.fill('Anna');
    await expect(button(page, 'Anna Testowa · +48600100200')).toBeVisible();
    await shot(page, '6-forma');
    await button(page, 'Anna Testowa · +48600100200').click();
    // An existing client has no email field here.
    await openDetails(page, n);
    await expect(page.getByRole('textbox')).toHaveCount(1);
    await shot(page, '7-klient-vybran');
    await button(page, n.save + ' · 120 zł').click();
    await expect
      .poll(() => writes)
      .toEqual([
        { serviceId: 's0', staffId: 'Ilian', start: date + 'T15:00:00+01:00', customerId: 'anna' },
      ]);
  });

  test('an empty place in the calendar asks only for the service', async ({ page }) => {
    const { asked, writes } = await session(page, 7);
    await hold(page, 'Nazar', '14:00', t.touch.visit);
    await expect(page.getByRole('heading', { name: 'Nazar · 14:00' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: n.findService })).toBeVisible();
    await shot(page, '8-iz-kalendarya');
    expect(asked).toHaveLength(0);
    await button(page, /^Broda ·/).click();
    await expect(page.getByText('✓ Nazar', { exact: true })).toBeVisible();
    await expect(chosenTime(page, n, '14:00')).toBeVisible();
    // Another service keeps the person and the time.
    await button(page, `${n.change}: ${n.service}`).click();
    await button(page, /^Koloryzacja ·/).click();
    await expect(chosenTime(page, n, '14:00')).toBeVisible();
    await openNewClient(page, n, '600 500 400');
    await expect(page.getByRole('textbox', { name: n.phone })).toHaveValue('600 500 400');
    await page.getByRole('textbox', { name: n.name }).fill('Marek');
    await button(page, n.save + ' · 110 zł').click();
    await expect
      .poll(() => writes)
      .toEqual([
        {
          serviceId: 's5',
          staffId: 'Nazar',
          start: date + 'T14:00:00+01:00',
          customer: { name: 'Marek', phone: '+48600500400', locale: 'ru' },
        },
      ]);
  });

  test('a single service is chosen by itself', async ({ page }) => {
    await session(page, 1);
    await hold(page, 'Nazar', '14:00', t.touch.visit);
    await expect(page.getByText(/^✓ Strzyżenie krótkie/)).toBeVisible();
    await expect(chosenTime(page, n, '14:00')).toBeVisible();
  });

  for (const outside of [true, false]) {
    test(`a service that does not fit offers earlier times, outside hours ${outside}`, async ({
      page,
    }) => {
      await session(page, 7, [], outside);
      await hold(page, 'Nazar', '18:00', t.touch.visit);
      await button(page, /^Włosy i broda ·/).click();
      const reason = fill(n.shortShift, { count: '20', name: 'Nazar', time: '19:00' });
      await expect(page.getByText(`${reason} ${n.freeEarlier}`)).toBeVisible();
      await expect(button(page, '17:00')).toHaveCount(0);
      await expect(button(page, '17:15')).toBeVisible();
      if (outside) await shot(page, '9-ne-khvataet-vremeni');
      // Every other time and day stays reachable.
      await openOtherTime(page, n);
      await expect(button(page, '17:00')).toBeVisible();
      await expect(button(page, n.nextDay)).toBeVisible();
      await expect(button(page, n.afterWork)).toHaveCount(outside ? 1 : 0);
      await button(page, '17:30').click();
      await expect(chosenTime(page, n, '17:30')).toBeVisible();
    });
  }
});

for (const locale of ['pl', 'uk', 'en'] as const) {
  test.describe(locale + ' 320px at 200%', () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true, locale });
    test('fits', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const n = t.newVisit;
      await session(page, 7);
      await hold(page, 'Nazar', '18:00', t.touch.visit);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const fits = async () => {
        await expectAuditTextFits(page.locator('#root'));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      };
      await expect(page.getByRole('heading', { name: 'Nazar · 18:00' })).toBeVisible();
      await fits();
      await button(page, /^Włosy i broda ·/).click();
      await expect(button(page, '17:30')).toBeVisible();
      await fits();
      await shot(page, locale + '-200-1');
      await openOtherTime(page, n);
      await fits();
      await shot(page, locale + '-200-2');
      await button(page, '17:30').click();
      await page.getByRole('textbox', { name: n.search }).fill('Anna');
      await expect(button(page, n.addClient)).toBeVisible();
      await fits();
      await shot(page, locale + '-200-3');
    });
  });
}
