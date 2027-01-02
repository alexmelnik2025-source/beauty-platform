import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DICTIONARIES } from '../lib/i18n/locales';
import { LOCALES } from '../lib/i18n/languages';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { addStaff, createSalon, layoutProblems, signInCabinet, warsawDay } from './web-salon';

/**
 * The public page of one specialist, /{locale}/b/{salon}/{specialist}, with a real salon: their own
 * price and times, the way into the booking, the short, old and wrong links, a specialist who left,
 * every language, and the "Mój link" card of the cabinet. All names are made up.
 */
const pl = DICTIONARIES.pl;
const NARROW = { width: 320, height: 700 };
const SERVICE = 'Haircut';
test.use({ viewport: NARROW, isMobile: true, locale: 'pl-PL' });

/** Nazar cuts for 75 zł in 45 minutes, Iga for the price list's 90 zł in 30. */
async function artistSalon(api: APIRequestContext) {
  const salon = await createSalon(api);
  const { base } = salon;
  const cut = await salon.post(`${base}/services`, {
    name: SERVICE,
    durationMinutes: 30,
    priceGrosze: 9_000,
  });
  const shave = await salon.post(`${base}/services`, {
    name: 'Shave',
    durationMinutes: 30,
    priceGrosze: 5_000,
  });
  const nazar = await addStaff(salon, 'Nazar', [cut.id]);
  const iga = await addStaff(salon, 'Iga', [cut.id, shave.id]);
  await salon.put(`${base}/services/${cut.id}/staff-prices`, {
    prices: [{ staffId: nazar.id, priceGrosze: 7_500 }],
  });
  await salon.put(`${base}/services/${cut.id}/staff-durations`, {
    durations: [{ staffId: nazar.id, durationMinutes: 45 }],
  });
  return { ...salon, cut, nazar, iga, page: `b/${salon.slug}/nazar` };
}
type ArtistSalon = Awaited<ReturnType<typeof artistSalon>>;

const title = (page: Page, name = 'Nazar') => page.getByRole('heading', { name, level: 1 });
const times = (page: Page) => page.getByTestId('artist-times').getByRole('link');
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
/** "Umów: Nazar, Haircut, niedziela, 3 stycznia, 09:00" → "09:00". */
const clockOf = (label: string) => /\d\d:\d\d/.exec(label)![0];

async function channels(salon: ArtistSalon) {
  const query = `from=${warsawDay(-1)}&to=${warsawDay(8)}`;
  const report = await salon.get<{
    channels: {
      items: { key: string; visits: number }[];
      qrStaff: { id: string; visits: number }[];
    };
  }>(`${salon.base}/reports?${query}`);
  return {
    channels: report.channels.items.map(({ key, visits }) => [key, visits]),
    staff: report.channels.qrStaff.map(({ id, visits }) => [id, visits]),
  };
}

test('their own price and times; a time leads to the contact details and the visit counts for their link', async ({
  page,
  request,
}) => {
  const salon = await artistSalon(request);
  const client = `client-${randomUUID()}@example.com`;
  await page.goto(`/s/${salon.slug}/nazar`);
  await expect(page).toHaveURL(`/pl/${salon.page}?utm_source=qr`);
  await expect(title(page)).toBeVisible();
  // Their own price and length, not those of the price list.
  await expect(page.getByText(/^75\szł · 45 min$/)).toBeVisible();
  await expect(page.getByText(/90\szł/)).toHaveCount(0);
  // Only what they do.
  await expect(page.getByRole('heading', { level: 3 })).toHaveText([SERVICE]);
  await noSideScroll(page);
  expect(await layoutProblems(page)).toEqual([]);
  await page.screenshot({ path: 'e2e/screenshots/n36-artist-page.png' });

  const first = times(page).first();
  const clock = clockOf((await first.getAttribute('aria-label'))!);
  await expect(first).toHaveAccessibleName(new RegExp(`^Umów: Nazar, ${SERVICE}, .+, ${clock}$`));
  await first.click();
  // The service, the specialist and the time are known: only who is coming is asked.
  await expect(page.getByText(/Termin czeka na Ciebie/)).toBeVisible();
  await expect(page.getByText(new RegExp(`${clock}`)).first()).toBeVisible();
  await page.getByLabel('Imię i nazwisko').fill('Anna Kowalska');
  await page.getByLabel('Telefon').fill('600 100 200');
  await page.getByLabel('E-mail').fill(client);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(client, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(page.getByRole('heading', { name: pl.booking.doneTitle })).toBeVisible();

  const day = await salon.get<{ appointments: { staff: { id: string }; priceGrosze: number }[] }>(
    `${salon.base}/calendar?from=${warsawDay()}&to=${warsawDay(8)}`,
  );
  expect(day.appointments).toEqual([
    expect.objectContaining({
      staff: { id: salon.nazar.id, displayName: 'Nazar' },
      priceGrosze: 7_500,
    }),
  ]);
  expect(await channels(salon)).toEqual({ channels: [['qr', 1]], staff: [[salon.nazar.id, 1]] });
});

test('short, old and id links lead to one address; a wrong one is not found', async ({
  page,
  request,
}) => {
  const salon = await artistSalon(request);
  const now = `/pl/b/${salon.slug}/nazar-bondar`;
  const { nazar, base, slug } = salon;
  await salon.patch(`${base}/staff/${nazar.id}`, {
    version: nazar.version,
    handle: 'nazar-bondar',
  });
  for (const [link, source] of [
    [`/s/${slug}/nazar-bondar`, '?utm_source=qr'],
    // Another source that the link names stays.
    [`/s/${slug}/nazar-bondar?utm_source=instagram`, '?utm_source=instagram'],
    // Printed before the specialist changed their address.
    [`/s/${slug}/nazar`, '?utm_source=qr'],
    [`/s/${slug.toUpperCase()}/NAZAR`, '?utm_source=qr'],
    [`/pl/b/${slug}/nazar`, ''],
    [`/pl/b/${slug}/${nazar.id}`, ''],
    // The codes printed before there was a page.
    [`/s/${slug}?utm_source=qr&staff=${nazar.id}`, '?utm_source=qr'],
    [`/pl/b/${slug}?staff=${nazar.id}`, ''],
  ] as const) {
    await page.goto(link);
    await expect(page, link).toHaveURL(now + source);
    await expect(title(page)).toBeVisible();
  }
  for (const link of [
    `/pl/b/${slug}/nobody`,
    `/pl/b/${slug}/${randomUUID()}`,
    `/pl/b/no-such-salon/nazar`,
    `/s/${slug}/nobody`,
    `/s/${slug}/%3Cb%3E`,
  ]) {
    const answer = await page.goto(link);
    expect(answer!.status(), link).toBe(404);
    await expect(title(page)).toHaveCount(0);
  }
  // A salon's own page with a name of its own is still that page.
  await page.goto(`/pl/b/${slug}/regulamin`);
  await expect(page.getByText('Booking terms of the test salon.')).toBeVisible();
});

test('a specialist who left: the others with their times, and the visit still counts for the link', async ({
  page,
  request,
}) => {
  const salon = await artistSalon(request);
  await salon.patch(`${salon.base}/staff/${salon.nazar.id}`, {
    version: salon.nazar.version,
    active: false,
  });
  await page.goto(`/s/${salon.slug}/nazar`);
  await expect(title(page, 'Nazar już tu nie przyjmuje')).toBeVisible();
  await expect(
    page.getByText(pl.artist.goneLead.replace('{salon}', salon.name), { exact: true }),
  ).toBeVisible();
  // Nothing about the person who left but the name.
  await expect(page.getByText(/75\szł/)).toHaveCount(0);
  await expect(page.getByTestId('artist-times')).toHaveCount(0);
  await expect(page.getByText(/^90\szł$/)).toBeVisible();
  await expect(page.getByRole('link', { name: pl.artist.seeSalon })).toHaveAttribute(
    'href',
    `/pl/b/${salon.slug}?utm_source=qr`,
  );
  await noSideScroll(page);
  expect(await layoutProblems(page)).toEqual([]);
  await page.screenshot({ path: 'e2e/screenshots/n36-artist-gone.png' });
  const time = page.getByRole('link', { name: new RegExp(`^Umów: Iga, ${SERVICE}, `) }).first();
  const href = new URL((await time.getAttribute('href'))!, 'http://localhost');
  expect(Object.fromEntries(href.searchParams)).toMatchObject({
    staff: salon.iga.id,
    service: salon.cut.id,
    utm_source: 'qr',
    code: salon.nazar.id,
  });
  const hold = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/holds'));
  await time.click();
  expect((await hold).postDataJSON()).toMatchObject({
    staffId: salon.iga.id,
    channel: 'qr',
    channelStaffId: salon.nazar.id,
  });
  await expect(page.getByText(/Termin czeka na Ciebie/)).toBeVisible();

  await page.goto(`/pl/${salon.page}`);
  await page.getByRole('link', { name: 'Iga', exact: true }).click();
  await expect(page).toHaveURL(`/pl/b/${salon.slug}/iga`);
  await expect(title(page, 'Iga')).toBeVisible();
});

test('the whole page works from the keyboard', async ({ page, request }) => {
  const salon = await artistSalon(request);
  await page.goto(`/pl/${salon.page}`);
  await expect(title(page)).toBeVisible();
  const expected = [
    salon.name,
    ...(await times(page).evaluateAll((links) => links.map((a) => a.getAttribute('aria-label')!))),
    `Umów: ${SERVICE}`,
    pl.booking.bookVisit,
  ];
  expect(expected.length).toBeGreaterThan(3);
  const visited: string[] = [];
  for (let press = 0; press < 30 && visited.at(-1) !== pl.booking.bookVisit; press += 1) {
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    const name = await focused.evaluate(
      (element) => element.getAttribute('aria-label') ?? element.textContent!.trim(),
    );
    visited.push(name);
    if (!expected.includes(name)) continue;
    // It is seen where the focus is, and the bar at the bottom does not lie over it.
    const outline = await focused.evaluate((element) => {
      const css = getComputedStyle(element);
      return css.outlineStyle !== 'none' || css.boxShadow !== 'none';
    });
    expect(outline, name).toBe(true);
    expect(
      await focused.evaluate((element) => {
        // The first line: a name may take two.
        const box = element.getClientRects()[0]!;
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return element === top || element.contains(top);
      }),
      name,
    ).toBe(true);
  }
  expect(visited.filter((name) => expected.includes(name))).toEqual(expected);
  await page.keyboard.press('Enter');
  // Nazar does one service: straight to the times.
  await expect(page.locator('.progress [aria-current="step"]')).toHaveText('Termin');
  await expect(page.getByRole('heading', { name: SERVICE })).toBeVisible();
});

test('every language has its own words, at 320 px too', async ({ page, request }) => {
  const salon = await artistSalon(request);
  for (const locale of LOCALES) {
    const t = DICTIONARIES[locale];
    const answer = await page.goto(`/${locale}/${salon.page}`);
    expect(answer!.status(), locale).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));
    await expect(title(page)).toBeVisible();
    await expect(page.getByTestId('artist-times')).toContainText(t.artist.nearest);
    await expect(
      page.getByRole('link', { name: t.booking.bookVisit, exact: true }),
      locale,
    ).toBeVisible();
    await expect(page.getByText(/\{\w+\}/)).toHaveCount(0);
    expect(await layoutProblems(page), locale).toEqual([]);
  }
  await salon.patch(`${salon.base}/staff/${salon.nazar.id}`, {
    version: salon.nazar.version,
    active: false,
  });
  for (const locale of LOCALES) {
    const t = DICTIONARIES[locale];
    await page.goto(`/${locale}/${salon.page}`);
    await expect(title(page, t.artist.gone.replace('{name}', 'Nazar'))).toBeVisible();
    await expect(page.getByRole('link', { name: t.artist.seeSalon }), locale).toBeVisible();
    expect(await layoutProblems(page), locale).toEqual([]);
  }
});

test('"Mój link" of the cabinet gives the short link, a code and the share menu', async ({
  browser,
  request,
}) => {
  const salon = await artistSalon(request);
  // Nazar's own account, by invitation.
  const email = `nazar-${randomUUID()}@example.com`;
  const password = randomUUID();
  await salon.post(`${salon.org}/invitations`, {
    email,
    role: 'staff',
    locationIds: [salon.base.split('/').pop()],
    staffMemberId: salon.nazar.id,
  });
  const invitation = await waitForEmail(email, /Zaproszenie/);
  const token = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  await request.post('/v1/auth/register', { data: { email, password, name: 'Nazar Test' } });
  const confirm = await waitForEmail(email, /Potwierdź adres/);
  await request.post('/v1/auth/verify-email', {
    data: { token: decodeURIComponent(/token=([^\s&]+)/.exec(confirm.text)![1]!) },
  });
  const login = await request.post('/v1/auth/login', {
    data: { email, password, clientType: 'mobile' },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const accepted = await request.post(`/v1/invitations/${token}/accept`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(accepted.ok()).toBe(true);

  const page = await signInCabinet(browser, { email, password });
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
      const shared: ShareData[] = [];
      Object.assign(window, { shared });
      Object.defineProperty(Navigator.prototype, 'share', {
        configurable: true,
        value: async (data: ShareData) => void shared.push(data),
      });
    });
    await page.goto('/pl/app/schedule');
    const card = page.getByTestId('my-link');
    const link = new URL(`/s/${salon.slug}/nazar`, page.url()).href;
    const field = card.getByRole('textbox', { name: pl.myLink.title });
    await expect(field).toHaveValue(link);
    await card.getByRole('button', { name: pl.actions.copy, exact: true }).click();
    await expect(card.getByRole('button', { name: pl.actions.copied, exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await card.getByRole('button', { name: pl.myLink.share, exact: true }).click();
    expect(
      await page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared),
    ).toEqual([{ title: `Nazar · ${salon.name}`, url: link }]);
    await expect(card.locator('svg title').first()).toHaveText(link);
    await page.setViewportSize(NARROW);
    await expect(field).toBeVisible();
    expect(await layoutProblems(card)).toEqual([]);

    await page.goto(link);
    await expect(title(page)).toBeVisible();
  } finally {
    await page.context().close();
  }
});

test('the client app opens the same links on the specialist', async ({ page, request }) => {
  const salon = await artistSalon(request);
  const app = await serveApp('mobile-client');
  try {
    for (const path of [
      `/s/${salon.slug}/nazar`,
      `/pl/b/${salon.slug}/nazar`,
      `/pl/b/${salon.slug}?staff=${salon.nazar.id}`,
    ]) {
      await page.goto(app.url + path);
      await expect(page.getByRole('heading', { name: 'Nazar', exact: true }), path).toBeVisible();
      await expect(page.getByText(/^75\s*zł · 45 min$/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Umów wizytę: Nazar' })).toBeVisible();
    }
  } finally {
    app.server.close();
  }
});
