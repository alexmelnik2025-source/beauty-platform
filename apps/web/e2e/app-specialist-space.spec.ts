import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';

/**
 * The menu of a specialist and what opens from it: «Мои клиенты», «Ждут места ко мне» and
 * «Моя ссылка для записи». With SPECIALIST_SHOTS=<folder> the screens are also saved as pictures.
 */
const url = useAuditPreview();
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  locale: 'ru',
});

const t = DICTIONARIES.ru;
const s = t.mySpace;
const NOW = new Date('2026-12-26T09:00:00Z');
const STAFF = '0190a1b2-0000-7000-8000-00000000abcd';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });

async function shot(page: Page, name: string) {
  const folder = process.env.SPECIALIST_SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}

const person = {
  id: STAFF,
  locationId: 'loc',
  userId: 'user',
  displayName: 'Лена',
  handle: 'lena',
  active: true,
  languages: ['pl'],
  specialties: [],
  customSpecialty: null,
  serviceIds: ['cut'],
  bio: null,
  sortOrder: 0,
  version: 1,
  photoUrl: null,
  createdAt: '2026-11-01T08:00:00Z',
  updatedAt: '2026-11-01T08:00:00Z',
};

const waiting = (id: string, extra: object = {}) => ({
  id,
  date: '2026-12-28',
  serviceId: 'cut',
  serviceName: 'Мужская стрижка',
  anyStaff: false,
  firstName: 'Марек',
  phone: null,
  email: null,
  status: 'waiting',
  createdAt: '2026-12-24T10:00:00Z',
  windowFrom: '12:00',
  windowTo: '15:00',
  needsPhone: false,
  ...extra,
});

const client = (id: string, name: string, visits: number, lastVisitAt: string) => ({
  id,
  name,
  visits,
  lastVisitAt,
});

async function open(
  page: Page,
  options: {
    permissions?: Parameters<typeof installAuditSession>[2];
    online?: boolean;
    active?: boolean;
    items?: object[];
  } = {},
) {
  await page.clock.setFixedTime(NOW);
  await installAuditSession(page, 'staff', options.permissions);
  const state = { items: options.items ?? [] };
  await page.route(`**${auditBase}/staff`, (route) =>
    route.fulfill({ json: [{ ...person, active: options.active ?? true }] }),
  );
  await page.route(`**${auditBase}`, (route) =>
    route.fulfill({
      json: {
        id: 'loc',
        organizationId: 'org',
        name: 'GESTALT',
        slug: 'gestalt',
        country: 'PL',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        city: 'Warszawa',
        defaultLocale: 'pl',
        onlineBookingEnabled: options.online ?? true,
        version: 1,
      },
    }),
  );
  await page.route(`**${auditBase}/waitlist/mine`, (route) =>
    route.fulfill({ json: { items: state.items } }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await expect(button(page, s.myClients)).toBeVisible();
  return state;
}

test('the menu starts with the specialist, their work and their clients', async ({ page }) => {
  await open(page, { items: [waiting('a'), waiting('b', { anyStaff: true })] });
  await expect(page.getByRole('heading', { name: 'Лена', exact: true })).toBeVisible();
  await expect(page.getByText(/^Мастер · /)).toBeVisible();
  const badge = button(page, 'Ждут места ко мне, ждёт: 2');
  await expect(badge).toBeVisible();
  await expect(badge.getByText('2', { exact: true })).toBeVisible();
  const order = [
    page.getByRole('heading', { name: s.work, exact: true }),
    button(page, t.schedule.open),
    page.getByRole('heading', { name: s.clients, exact: true }),
    button(page, s.myClients),
    badge,
    button(page, s.myLink),
    button(page, t.reviews.open),
    button(page, t.vouchers.open),
    page.getByRole('heading', { name: s.salon, exact: true }),
    button(page, t.shop.open),
    button(page, t.profile.open),
  ];
  let previous = -1;
  for (const item of order) {
    const box = (await item.boundingBox())!;
    expect(box.y).toBeGreaterThan(previous);
    previous = box.y;
  }
  // Nothing opened by the owner: only the shop to sell from; no day-off request either.
  await expect(button(page, t.services.open)).toHaveCount(0);
  await expect(page.getByText(/выходной/i)).toHaveCount(0);
  // The last row of a card has no divider and the card ends right after it.
  for (const last of [t.schedule.open, t.vouchers.open, t.shop.open].map((n) => button(page, n))) {
    const gap = await last.evaluate((row) => {
      const card = row.parentElement!;
      return {
        divider: getComputedStyle(row).borderBottomWidth,
        below: card.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom,
        above:
          card.firstElementChild!.getBoundingClientRect().top - card.getBoundingClientRect().top,
      };
    });
    expect(gap.divider).toBe('0px');
    expect(Math.abs(gap.below - gap.above)).toBeLessThan(1);
  }
  await shot(page, 'mm-menu');
});

test('sections the owner opened for a specialist stay reachable', async ({ page }) => {
  await open(page, {
    permissions: { manageTeam: true, manageServices: true, viewOwnEarnings: true },
  });
  await expect(page.getByRole('heading', { name: s.salon, exact: true })).toBeVisible();
  for (const name of [t.businessMenu.teamAndHours, t.services.open, t.reports.open])
    await expect(button(page, name)).toBeVisible();
});

test('my link: the code, the link, sending and copying', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: unknown) => {
        (window as unknown as { shared: unknown }).shared = data;
      },
    });
  });
  await open(page);
  await button(page, s.myLink).click();
  const link = page.getByTestId('my-link');
  await expect(link).toHaveText('gestalt / lena');
  await expect(page.getByTestId('my-qr')).toHaveAccessibleName(/Лена/);
  // Drawn, and big enough for another phone to read.
  await expect
    .poll(async () => (await page.getByTestId('my-qr').boundingBox())?.width ?? 0)
    .toBeGreaterThan(120);
  await expect(page.getByText(s.hint.replace('{salon}', 'GESTALT'), { exact: true })).toBeVisible();
  await shot(page, 'mm-link');
  await button(page, s.copy).click();
  await expect(page.getByText(t.bookingLink.copied, { exact: true })).toBeVisible();
  const address = await page.evaluate(() => navigator.clipboard.readText());
  expect(address).toMatch(/^https?:\/\/[^?]+\/s\/gestalt\/lena$/);
  await button(page, s.send).click();
  await expect
    .poll(() => page.evaluate(() => JSON.stringify((window as { shared?: unknown }).shared) ?? ''))
    .toContain(address);
  await button(page, `‹ ${t.navigation.more}`).click();
  await expect(button(page, s.myLink)).toBeVisible();
});

for (const [name, options, text] of [
  ['online booking is off', { online: false }, s.off],
  ['the profile is off', { active: false }, s.inactive],
] as const)
  test(`my link says why there is none: ${name}`, async ({ page }) => {
    await open(page, options);
    await button(page, s.myLink).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(page.getByTestId('my-qr')).toHaveCount(0);
    await expect(button(page, s.send)).toHaveCount(0);
  });

test('my clients: a plain list with search, pages, an error and a card', async ({ page }) => {
  await open(page);
  const everyone = [
    client('marek', 'Марек', 12, '2026-12-20T10:00:00Z'),
    client('olga', 'Ольга', 7, '2026-12-18T10:00:00Z'),
    client('viktor', 'Виктор', 5, '2026-11-02T10:00:00Z'),
    client('anna', 'Анна', 3, '2025-12-11T10:00:00Z'),
    ...Array.from({ length: 30 }, (_, i) =>
      client(`c${i}`, `Клиент ${i + 1}`, 1, '2025-06-01T10:00:00Z'),
    ),
  ];
  let fail = true;
  const asked: string[] = [];
  await page.route(`**${auditBase}/my-clients?*`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query.toString());
    if (fail) return route.fulfill({ status: 500, json: {} });
    const found = everyone.filter((c) =>
      c.name.toLowerCase().includes((query.get('search') ?? '').toLowerCase()),
    );
    const offset = Number(query.get('offset'));
    return route.fulfill({
      json: {
        total: found.length,
        items: found.slice(offset, offset + Number(query.get('limit'))),
      },
    });
  });
  await button(page, s.myClients).click();
  await expect(page.getByRole('alert')).toBeVisible();
  fail = false;
  await button(page, t.retry).click();
  await expect(page.getByRole('heading', { name: 'Все · 34' })).toBeVisible();
  await expect(button(page, 'Марек, 12 визитов, последний 20 декабря')).toBeVisible();
  await expect(button(page, 'Анна, 3 визита, последний 11 декабря 2025 г.')).toBeVisible();
  await expect(page.getByText(/пора позвать/i)).toHaveCount(0);
  await expect(button(page, /записать/i)).toHaveCount(0);
  await shot(page, 'mm-clients');
  await button(page, s.more).click();
  await expect(button(page, /^Клиент 30,/)).toBeVisible();
  await expect(button(page, s.more)).toHaveCount(0);
  const search = page.getByRole('textbox', { name: s.clientName });
  await search.fill('оль');
  await expect(page.getByRole('heading', { name: 'Найдено · 1' })).toBeVisible();
  await expect(button(page, /^Марек,/)).toHaveCount(0);
  expect(new URLSearchParams(asked.at(-1)).get('search')).toBe('оль');
  await search.fill('нет такого');
  await expect(page.getByText(s.nobody, { exact: true })).toBeVisible();
  await search.fill('');
  const card = page.waitForRequest('**/v1/organizations/org/customers/marek');
  await button(page, /^Марек,/).click();
  await card;
});

const slots = (times: string[]) => ({
  timezone: 'Europe/Warsaw',
  durationMinutes: 45,
  slots: times.map((time) => ({
    date: '2026-12-28',
    time,
    start: `2026-12-28T${String(Number(time.slice(0, 2)) - 1).padStart(2, '0')}${time.slice(2)}:00.000Z`,
    staffIds: [STAFF],
  })),
});

test('waiting for me: the specialist books a client at their own free time', async ({ page }) => {
  const state = await open(page, {
    items: [
      waiting('marek'),
      waiting('ola', { firstName: 'Оля', anyStaff: true, windowFrom: null, windowTo: null }),
      waiting('jan', { firstName: 'Ян', needsPhone: true }),
      waiting('eva', { firstName: 'Ева', status: 'offered' }),
    ],
  });
  const asked: URLSearchParams[] = [];
  await page.route(`**${auditBase}/availability?*`, (route) => {
    asked.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: slots(['11:30', '12:00', '13:15', '14:30']) });
  });
  const bodies: unknown[] = [];
  let answer: (route: Route) => Promise<void> = (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: 'SLOT_TAKEN', message: 'Slot is taken' } },
    });
  await page.route(`**${auditBase}/appointments`, (route) => {
    bodies.push(route.request().postDataJSON());
    return answer(route);
  });
  await button(page, 'Ждут места ко мне, ждёт: 4').click();
  await expect(page.getByText('Марек', { exact: true })).toBeVisible();
  await expect(page.getByText(s.onlyMe, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(s.anyone, { exact: true })).toHaveCount(1);
  await expect(page.getByText('Ждёт с 24 декабря', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/12:00–15:00/).first()).toBeVisible();
  await expect(page.getByText(s.needsPhone, { exact: true })).toHaveCount(1);
  await expect(page.getByText(s.offered, { exact: true })).toHaveCount(1);
  await expect(button(page, /^Выбрать время/)).toHaveCount(2);
  await shot(page, 'mm-wait');

  await button(page, 'Выбрать время: Марек').click();
  await expect(button(page, '12:00')).toBeVisible();
  await expect(button(page, '13:15')).toBeVisible();
  // Outside the hours the client asked for, or too long to fit in them.
  await expect(button(page, '11:30')).toHaveCount(0);
  await expect(button(page, '14:30')).toHaveCount(0);
  expect(asked[0]!.get('staffId')).toBe(STAFF);
  await button(page, '13:15').click();
  await button(page, 'Записать на 13:15').click();
  await expect(page.getByRole('alert')).toBeVisible();
  // The time was taken: the free times are read again and nothing is chosen.
  await expect.poll(() => asked.length).toBe(2);
  await expect(button(page, 'Записать на 13:15')).toHaveCount(0);

  answer = (route) => route.fulfill({ status: 201, json: { id: 'new' } });
  await button(page, '12:00').click();
  state.items = state.items.slice(1);
  await button(page, 'Записать на 12:00').click();
  await expect(page.getByRole('status').filter({ hasText: /^Марек: визит .*12:00/ })).toBeVisible();
  await expect(button(page, 'Выбрать время: Марек')).toHaveCount(0);
  expect(bodies.at(-1)).toEqual({
    serviceId: 'cut',
    staffId: STAFF,
    start: '2026-12-28T11:00:00.000Z',
    waitlistEntryId: 'marek',
  });
  await button(page, `‹ ${t.navigation.more}`).click();
  await expect(button(page, 'Ждут места ко мне, ждёт: 3')).toBeVisible();
});

test('waiting for me: only looking without the right to add visits; empty; refused', async ({
  page,
}) => {
  const state = await open(page, {
    permissions: { createOwnAppointments: false },
    items: [waiting('marek', { phone: '+48600100200', email: 'marek@example.com' })],
  });
  const row = button(page, /^Ждут места ко мне/);
  await row.click();
  await expect(page.getByText('Марек', { exact: true })).toBeVisible();
  await expect(button(page, /^Выбрать время/)).toHaveCount(0);
  // The server sends contacts only to those who may see them.
  await expect(button(page, '+48600100200')).toBeVisible();
  const back = button(page, `‹ ${t.navigation.more}`);
  await back.click();
  state.items = [];
  await row.click();
  await expect(page.getByText(s.nobodyWaits, { exact: true })).toBeVisible();
  await back.click();
  await page.route(`**${auditBase}/waitlist/mine`, (route) =>
    route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'No' } } }),
  );
  await row.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(button(page, t.retry)).toBeVisible();
});

test.describe('a small phone with large text', () => {
  test.use({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 1 });
  test('nothing is cut off', async ({ page }) => {
    await open(page, { items: [waiting('a', { firstName: 'Александра-Валентина' })] });
    await scaleAuditText(page, page.getByRole('heading', { name: 'Лена', exact: true }));
    const back = button(page, `‹ ${t.navigation.more}`);
    const row = button(page, /^Ждут места ко мне/);
    for (const item of [row, button(page, s.myLink), button(page, t.vouchers.open)])
      await expectAuditTextFits(item);
    await row.click();
    await expectAuditTextFits(page.getByText('Александра-Валентина', { exact: true }));
    await expectAuditTextFits(button(page, /^Выбрать время/));
    await back.click();
    await button(page, s.myLink).click();
    for (const item of [page.getByTestId('my-link'), button(page, s.send), button(page, s.copy)])
      await expectAuditTextFits(item);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await back.click();
    await page.route(`**${auditBase}/my-clients?*`, (route) =>
      route.fulfill({
        json: {
          total: 1,
          items: [client('x', 'Александра Константинопольская', 21, '2025-09-20T10:00:00Z')],
        },
      }),
    );
    await button(page, s.myClients).click();
    await expectAuditTextFits(button(page, /^Александра/));
  });
});
