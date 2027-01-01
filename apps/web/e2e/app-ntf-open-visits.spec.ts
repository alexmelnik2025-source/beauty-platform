import { expect, test, type Page } from '@playwright/test';
import type { OpenVisits } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import type { Notice } from '../../mobile-business/src/notifications';
import { openVisitsWords } from '../../mobile-business/src/screens/openVisitsWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const feedPath = '**/v1/me/notifications?*';
const openPath = '**/v1/me/notifications/open-visits?*';
const shots = process.env.NTF_SHOTS;
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  locale: 'ru-RU',
});

const t = DICTIONARIES.ru;
const n = t.notifications;
const now = '2026-12-26T22:30:00Z';

type OpenVisit = OpenVisits['visits'][number];
const visit = (id: string, date: string, time: string, customerName: string | null, i = 0) => ({
  appointmentId: id,
  date,
  time,
  customerName,
  serviceName: ['Strzyżenie krótkie', 'Broda', 'Włosy i broda'][i % 3]!,
  staffName: 'Ilian',
});
/** Sixteen visits on four days, as the server answers. */
const allOpen = (): OpenVisit[] => [
  visit('v0', '2026-12-14', '10:00', 'Ola Demo'),
  visit('v1', '2026-12-14', '11:00', 'Emil Demo', 1),
  visit('v2', '2026-12-14', '11:50', null, 2),
  visit('v3', '2026-12-14', '13:25', 'Adam Demo'),
  visit('v4', '2026-12-14', '14:30', 'Jan Demo'),
  visit('v5', '2026-12-14', '16:00', 'Marek Demo', 1),
  visit('v6', '2026-12-13', '10:00', 'Nina Demo'),
  visit('v7', '2026-12-13', '11:00', 'Lena Demo', 1),
  visit('v8', '2026-12-13', '11:50', 'Ola Demo', 2),
  visit('v9', '2026-12-13', '13:00', 'Iga Demo'),
  visit('v10', '2026-12-08', '09:00', 'Ewa Demo'),
  visit('v11', '2026-12-08', '10:00', 'Piotr Demo', 1),
  visit('v12', '2026-12-08', '11:00', 'Tomek Demo', 2),
  visit('v13', '2026-12-08', '12:00', 'Kasia Demo'),
  visit('v14', '2026-12-08', '13:00', 'Leon Demo', 1),
  visit('v15', '2026-12-07', '13:00', 'Zofia Demo', 1),
];
const answer = (visits: OpenVisit[], limit = 100): OpenVisits => ({
  total: visits.length,
  days: [...new Set(visits.map((v) => v.date))].map((date) => ({
    date,
    count: visits.filter((v) => v.date === date).length,
  })),
  visits: visits.slice(0, limit),
});

const notice = (
  id: string,
  type: Notice['type'],
  createdAt: string,
  data: Partial<Notice['data']> = {},
  read = false,
): Notice => ({
  id,
  organizationId: 'org',
  type,
  appointmentId: null,
  read,
  createdAt,
  data: { locationId: 'loc', date: '2026-12-26', time: '10:00', ...data },
});
const visitData = { by: 'client', serviceName: 'Strzyżenie krótkie', staffName: 'Ilian' } as const;
const feed = (): Notice[] => [
  notice('booked', 'appointment.booked', '2026-12-26T22:13:00Z', {
    ...visitData,
    date: '2027-01-02',
    time: '10:55',
    customerName: 'Александр М.',
  }),
  notice('unclosed', 'visits.unclosed', '2026-12-26T21:00:00Z', { visits: [] }),
  notice('moved', 'appointment.rescheduled', '2026-12-26T17:40:00Z', {
    ...visitData,
    date: '2026-12-27',
    time: '16:00',
    customerName: 'Kamil D.',
    staffName: 'Kasia',
  }),
  notice('today', 'summary.morning', '2026-12-26T07:30:00Z', {
    staffName: 'Ilian',
    summary: { visits: 6, byStaff: [{ staffName: 'Ilian', visits: 6 }], newClients: 0, wishes: [] },
  }),
  notice(
    'cancelled',
    'appointment.cancelled',
    '2026-12-25T11:05:00Z',
    { ...visitData, date: '2026-12-25', time: '11:00', customerName: 'Ola D.' },
    true,
  ),
  notice('past', 'summary.morning', '2026-12-25T07:30:00Z', { date: '2026-12-25' }),
  notice(
    'stock',
    'shop.low_stock',
    '2026-12-14T09:00:00Z',
    { productName: 'Olejek do brody', stock: 1, threshold: 3 },
    true,
  ),
];

async function openInbox(page: Page, role: 'owner' | 'staff', visits: OpenVisit[], news = feed()) {
  await page.clock.setFixedTime(new Date(now));
  await installAuditSession(page, role);
  const queries: URLSearchParams[] = [];
  await page.route(feedPath, (route) => route.fulfill({ json: news }));
  await page.route(openPath, (route) => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    return route.fulfill({ json: answer(visits, Number(query.get('limit'))) });
  });
  await page.route('**' + auditBase + '/appointments/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const open = allOpen().find((v) => v.appointmentId === id)!;
    await route.fulfill({ json: detail(open, 'confirmed') });
  });
  // The visit card marks it; the server then leaves the visit out of the list.
  await page.route('**' + auditBase + '/appointments/*/status', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const at = visits.findIndex((v) => v.appointmentId === id);
    const [closed] = visits.splice(at, 1);
    await route.fulfill({ json: detail(closed!, route.request().postDataJSON().status) });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: n.open, exact: true }).click();
  await expect(page.getByRole('heading', { name: n.title, exact: true })).toBeVisible();
  return queries;
}
const detail = (v: OpenVisit, status: string) => ({
  id: v.appointmentId,
  version: 1,
  date: v.date,
  time: v.time,
  start: `${v.date}T09:00:00Z`,
  end: `${v.date}T09:30:00Z`,
  status,
  durationMinutes: 30,
  service: { id: 'svc', name: v.serviceName },
  staff: { id: 'staff', displayName: v.staffName },
  customer: { id: 'client', name: v.customerName },
  priceGrosze: 5000,
  tipGrosze: 0,
  paidAt: null,
});
const count = (form: 'one' | 'few' | 'many', total: number) =>
  fill(n.openVisits.count[form], { n: String(total) });

test('the card opens the list, a visit closed there leaves both, the last one takes the card away', async ({
  page,
}) => {
  const visits = allOpen();
  const queries = await openInbox(page, 'staff', visits);
  const card = page.getByTestId('open-visits');
  await expect(card).toContainText('Не закрыто 16 визитов');
  await expect(card).toContainText('14 декабря · 13 декабря · 8 декабря · +1');
  // One salon only: nothing to tell apart.
  await expect(card).not.toContainText('Studio DR');
  expect([...queries[0]!]).toEqual([
    ['locationId', 'loc'],
    ['limit', '100'],
  ]);
  // The reminder itself is not a row any more.
  await expect(page.getByRole('list', { name: n.title }).getByRole('listitem')).toHaveCount(5);
  if (shots) await page.screenshot({ path: `${shots}/ntf-1.png` });

  const close = card.getByRole('button', { name: n.openVisits.title, exact: true });
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(page.getByRole('heading', { name: n.openVisits.title, level: 1 })).toBeVisible();
  await expect(page.getByText(n.openVisits.hint, { exact: true })).toBeVisible();
  const rows = page.getByRole('listitem').getByRole('button');
  // First only the days; whose visits they are goes without saying for a specialist.
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAccessibleName('14 декабря, Понедельник, Не закрыто 6 визитов');
  await expect(rows.nth(3)).toHaveAccessibleName('7 декабря, Понедельник, Не закрыт 1 визит');
  if (shots) await page.screenshot({ path: `${shots}/ntf-2.png` });
  await rows.nth(0).click();
  await expect(page.getByRole('heading', { name: '14 декабря', level: 1 })).toBeVisible();
  await expect(page.getByText('Осталось рассчитать 6 визитов.')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(rows).toHaveCount(6);
  // Their own visits: no own name; a client without a name as elsewhere in the app.
  await expect(rows.nth(0)).toHaveAccessibleName('10:00, Ola Demo, Strzyżenie krótkie');
  await expect(rows.nth(2)).toHaveAccessibleName(`11:50, ${t.day.walkIn}, Włosy i broda`);
  if (shots) await page.screenshot({ path: `${shots}/ntf-3.png` });

  // Six rows are less than a tall phone: leave room to scroll.
  await page.setViewportSize({ width: 390, height: 500 });
  const list = page.getByTestId('open-visits-list');
  await list.evaluate((el) => {
    el.scrollTop = 100;
  });
  const kept = await list.evaluate((el) => el.scrollTop);
  expect(kept).toBeGreaterThan(50);
  const closeVisit = async (name: RegExp) => {
    await page.getByRole('button', { name }).click();
    await page.getByRole('button', { name: t.visit.markNoShow, exact: true }).click();
    await expect
      .poll(() => visits.some((v) => name.test(`${v.time}, ${v.customerName}`)))
      .toBe(false);
    await page.getByRole('button', { name: t.visit.back, exact: true }).click();
  };
  await closeVisit(/14:30, Jan Demo/);
  await expect(rows).toHaveCount(5);
  await expect(page.getByText('Осталось рассчитать 5 визитов.')).toBeVisible();
  await expect
    .poll(async () => Math.abs((await list.evaluate((el) => el.scrollTop)) - kept))
    .toBeLessThan(80);

  const toDays = page.getByRole('button', { name: `‹ ${n.openVisits.title}`, exact: true });
  await toDays.click();
  await expect(rows.nth(0)).toHaveAccessibleName('14 декабря, Понедельник, Не закрыто 5 визитов');
  await page.getByRole('button', { name: `‹ ${n.title}`, exact: true }).click();
  await expect(card).toContainText(count('many', 15));

  // Closed on another phone meanwhile: the number is what the server says now.
  visits.splice(1);
  await page.getByRole('button', { name: t.day.refresh, exact: true }).click();
  await expect(card).toContainText('Не закрыт 1 визит');
  await close.click();
  await expect(rows).toHaveCount(1);
  await rows.click();
  // The last visit of the day takes the day away too.
  await closeVisit(/10:00, Ola Demo/);
  await expect(page.getByRole('status')).toHaveText(n.openVisits.empty);
  await expect(page.getByText(n.openVisits.hint, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: `‹ ${n.title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: n.title, exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('news by day without past plans; read all clears every dot', async ({ page }) => {
  const news = feed();
  await openInbox(page, 'staff', [], news);
  const list = page.getByRole('list', { name: n.title });
  await expect(list.getByRole('heading', { level: 2 })).toHaveText([
    n.groups.today,
    n.groups.yesterday,
    n.groups.earlier,
  ]);
  const items = list.getByRole('listitem');
  await expect(items).toHaveCount(5);
  await expect(items.nth(0).getByRole('button')).toHaveAccessibleName(
    `${n.unread}: ${n.kind.booked}, Сб, 2 января, 10:55, Александр М. · Strzyżenie krótkie, ${n.byClient}, 23:13`,
  );
  await expect(items.nth(2)).toContainText(n.alerts.mine);
  await expect(list.getByText(n.alerts.mine)).toHaveCount(1);
  await expect(list.getByText(n.alerts.morning)).toHaveCount(0);
  await expect(items.nth(3)).toContainText('12:05');
  await expect(items.nth(4)).toContainText('14.12');
  // Their own calendar: only the visit moved to a colleague (the signed-in one is Anna) has a name.
  await expect(list.getByText('Kasia')).toHaveCount(1);
  await expect(items.nth(1)).toContainText('Kamil D. · Strzyżenie krótkie · Kasia');
  await expect(list).not.toContainText('Ilian');
  await expect(items.nth(3)).toContainText(`${n.kind.cancelled} ${n.byClient}`);
  await expect(page.getByTestId('unread-dot')).toHaveCount(3);

  const all = page.getByRole('button', { name: n.readAll, exact: true });
  const box = (await all.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  const writes: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { updated: 5 } });
  });
  await all.click();
  await expect(all).toHaveCount(0);
  await expect(page.getByTestId('unread-dot')).toHaveCount(0);
  // What the list hides is read too, so no other bell keeps ringing for it.
  expect(writes).toEqual([{ ids: ['booked', 'unclosed', 'moved', 'today', 'past'] }]);
});

test('only hidden rows: nothing is unread and the inbox is empty', async ({ page }) => {
  const hidden = feed().filter((x) => ['unclosed', 'past'].includes(x.id));
  await openInbox(page, 'staff', [], hidden);
  await expect(page.getByRole('status')).toHaveText(n.empty);
  await expect(page.getByRole('button', { name: n.readAll, exact: true })).toHaveCount(0);
});

test('unread news on a page not loaded yet can still be read', async ({ page }) => {
  const read = Array.from({ length: 100 }, (_, i) =>
    notice(`r${i}`, 'appointment.cancelled', '2026-12-20T10:00:00Z', visitData, true),
  );
  const old = notice('old', 'appointment.cancelled', '2026-12-01T10:00:00Z', visitData);
  let unread = 1;
  await page.clock.setFixedTime(new Date(now));
  await installAuditSession(page, 'owner');
  await page.route('**/v1/me/notifications/unread-count?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('locationId')).toBe('loc');
    return route.fulfill({ json: { unread } });
  });
  await page.route(feedPath, (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: query.has('before') ? [old] : read });
  });
  const writes: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (route) => {
    writes.push(route.request().postDataJSON());
    unread = 0;
    return route.fulfill({ json: { updated: 1 } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: `${n.open} (1)`, exact: true }).click();
  await expect(page.getByTestId('unread-dot')).toHaveCount(0);
  const all = page.getByRole('button', { name: n.readAll, exact: true });
  await all.click();
  await expect(all).toHaveCount(0);
  expect(writes).toEqual([{ ids: ['old'] }]);
});

test('an owner sees who the visits belong to; a long list is read whole at once', async ({
  page,
}) => {
  const visits = Array.from({ length: 130 }, (_, i) => ({
    ...visit(`v${i}`, i < 120 ? '2026-12-14' : '2026-12-13', '10:00', `Klient ${i}`),
    staffName: i % 3 ? 'Ilian' : 'Kasia',
  }));
  const queries = await openInbox(page, 'owner', visits);
  const list = page.getByRole('list', { name: n.title });
  await expect(list.getByRole('button', { name: /Kamil D\. · .* · Kasia/ })).toBeVisible();
  await expect(page.getByTestId('open-visits')).toContainText('Не закрыто 130 визитов');
  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  const rows = page.getByRole('listitem').getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAccessibleName(
    '14 декабря, Понедельник · 2 мастера, Не закрыто 120 визитов',
  );
  expect(queries.map((q) => q.get('limit'))).toEqual(['100', '1000']);
  await rows.nth(0).click();
  await expect(rows).toHaveCount(120);
  await expect(rows.first()).toHaveAccessibleName('10:00, Klient 0, Strzyżenie krótkie, Kasia');
  await expect(page.getByRole('radio')).toHaveText(['Все 120', 'Kasia 40', 'Ilian 80']);
  await page.getByRole('radio', { name: 'Kasia 40' }).click();
  await expect(rows).toHaveCount(40);
  await expect(page.getByText('Осталось рассчитать 40 визитов.')).toBeVisible();
  // The choice survives a visit opened from the list.
  await rows.first().click();
  await page.getByRole('button', { name: t.visit.back, exact: true }).click();
  await expect(rows).toHaveCount(40);
  await page.getByRole('radio', { name: 'Все 120' }).click();
  await expect(rows).toHaveCount(120);
});

test('more than the server gives at once is said on the day', async ({ page }) => {
  const visits = Array.from({ length: 1005 }, (_, i) =>
    visit(`v${i}`, i < 990 ? '2026-12-14' : '2026-12-13', '10:00', `Klient ${i}`),
  );
  const queries = await openInbox(page, 'owner', visits);
  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  const older = page.getByRole('button', { name: /^13 декабря/ });
  // Five visits are missing: whose they are is not known.
  await expect(older).toHaveAccessibleName('13 декабря, Воскресенье, Не закрыто 15 визитов');
  await expect(page.getByRole('button', { name: /^14 декабря/ })).toHaveAccessibleName(/Ilian/);
  await older.click();
  await expect(page.getByRole('listitem')).toHaveCount(10);
  await expect(page.getByText(/^Загружено 10 из 15\./)).toBeVisible();
  expect(queries).toHaveLength(2);
});

test('a failed count offers a retry and leaves the news alone; a failed refresh keeps the list', async ({
  page,
}) => {
  const visits = allOpen().slice(0, 3);
  await openInbox(page, 'staff', visits);
  let failing = true;
  await page.route(openPath, (route) =>
    failing ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
  );
  await page.getByRole('button', { name: t.day.refresh, exact: true }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(n.openVisits.loadError);
  await expect(page.getByRole('list', { name: n.title }).getByRole('listitem')).toHaveCount(5);
  const retry = page.getByRole('button', { name: `${t.retry}: ${n.openVisits.title}` });
  failing = false;
  await retry.click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId('open-visits')).toContainText('Не закрыто 3 визита');

  await page.getByRole('button', { name: n.openVisits.title, exact: true }).click();
  await page.getByRole('button', { name: /^14 декабря/ }).click();
  await page.getByRole('button', { name: /Ola Demo/ }).click();
  await expect(page.getByRole('button', { name: t.visit.markNoShow, exact: true })).toBeVisible();
  failing = true;
  await page.getByRole('button', { name: t.visit.back, exact: true }).click();
  await expect(alert).toHaveText(n.openVisits.loadError);
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await page.route(openPath, (route) => route.abort('internetdisconnected'));
  await retry.click();
  const banner = page.getByTestId('offline-banner');
  await expect(banner.getByRole('alert')).toHaveText(t.offline.title);
  await page.unroute(openPath);
  await page.route(openPath, (route) => route.fulfill({ json: answer(visits.slice(1)) }));
  await banner.getByRole('button', { name: t.offline.retry }).click();
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await expect(banner).toHaveCount(0);
});

for (const [locale, text] of [
  ['pl', 'Niezamkniętych 16 wizyt'],
  ['en', '16 visits not closed'],
  ['uk', 'Не закрито 16 візитів'],
] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 } });
    test('the card, the news and the list fit at 200% text', async ({ page }) => {
      const words = DICTIONARIES[locale];
      await page.clock.setFixedTime(new Date(now));
      await installAuditSession(page, 'owner');
      await page.route(feedPath, (route) => route.fulfill({ json: feed() }));
      await page.route(openPath, (route) => route.fulfill({ json: answer(allOpen()) }));
      await page.goto(url());
      await page.getByRole('tab', { name: words.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: words.notifications.open, exact: true }).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const list = page.getByRole('list', { name: words.notifications.title });
      await expect(page.getByTestId('open-visits')).toContainText(text);
      await expectAuditTextFits(page.getByTestId('open-visits'));
      await expectAuditTextFits(list.getByRole('button', { name: words.notifications.readAll }));
      for (const row of await list.getByRole('listitem').all()) await expectAuditTextFits(row);
      await page
        .getByRole('button', { name: words.notifications.openVisits.title, exact: true })
        .click();
      await expectAuditTextFits(page.getByTestId('open-visits-list'));
      await page.getByRole('listitem').first().getByRole('button').click();
      await expect(page.getByRole('listitem')).toHaveCount(6);
      await expectAuditTextFits(page.getByTestId('open-visits-list'));
      await expectAuditTextFits(
        page.getByRole('button', { name: openVisitsWords[locale].queue, exact: true }),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  });
}
