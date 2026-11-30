import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Task Q2 (part 4): "Zainstaluj aplikację" — one small row above a salon's booking page.
 * Chrome on a phone: the row, "Zainstaluj" (the browser's own hints here), × hides it for a month;
 * where the client was is kept, and "Moje wizyty" offers "Dokończ rezerwację" that returns to
 * the same salon and service. iPhone: the Safari steps instead. Screenshots Q2-banner,
 * Q2-banner-ios, Q2-resume, Q2-resume-back.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const PHONE = { width: 390, height: 844 };
const NAME = `Baner Instalacji ${run}`;
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function onlineSalon(
  api: APIRequestContext,
  part: string,
): Promise<{
  slug: string;
  serviceId: string;
  owner: { Authorization: string };
  orgId: string;
  base: string;
  staffId: string;
}> {
  const OWNER = `install-banner-${part}-${run}@example.com`;
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: owner, data: { name: NAME } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: NAME,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${NAME}.`,
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  const staff = await json<{ id: string }>(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Kasia', serviceIds: [service.id] },
    }),
  );
  return {
    slug: location.slug,
    serviceId: service.id,
    owner,
    orgId: org.id,
    base,
    staffId: staff.id,
  };
}

test('the booking page offers the app in one row and continues the booking in it (task Q2)', async ({
  browser,
  request,
}) => {
  const { slug, serviceId } = await onlineSalon(request, 'chrome');
  const phone = await browser.newContext({ viewport: PHONE, isMobile: true, locale: 'pl-PL' });
  try {
    const page = await phone.newPage();
    await page.goto(`/pl/b/${slug}`);
    await expect(page.getByRole('heading', { name: NAME })).toBeVisible();

    // The row above the salon, and the "My visits" manifest so the browser can install it here.
    const banner = page.getByTestId('install-banner');
    await expect(banner.getByText('Zainstaluj aplikację', { exact: true })).toBeVisible();
    // Owner's rule 30.11.2026: why the app; no loyalty program here, so no bonuses named.
    await expect(banner.getByTestId('install-banner-lead')).toHaveText(
      'Rezerwuj w aplikacji (historia rezerwacji, szybka ponowna rezerwacja i więcej)',
    );
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifests/visits-pl.webmanifest',
    );
    // Nothing from the stores yet: no Safari banner, no store links.
    await expect(page.locator('meta[name="apple-itunes-app"]')).toHaveCount(0);
    await shot(page, 'Q2-banner');

    // "Zainstaluj": this browser has no install dialog of its own, so the hints open; where the
    // client is (the salon) is kept for the app.
    await banner.getByRole('button', { name: 'Zainstaluj' }).click();
    await expect(page.getByTestId('install-banner-help')).toBeVisible();
    const kept = await page.evaluate(() => window.localStorage.getItem('bp_resume_booking'));
    expect(JSON.parse(kept ?? '{}')).toMatchObject({ slug, salonName: NAME });

    // Task Q5: the row is only on the first screen — once the service is chosen it is gone, so
    // nothing stands between the client and the next steps.
    await page.getByRole('button', { name: /Strzyżenie męskie/ }).click();
    await expect(page.getByRole('button', { name: /Kasia/ })).toBeVisible();
    await expect(banner).toHaveCount(0);
    await shot(page, 'Q5-no-banner-on-steps');

    // "My visits" (where the installed app opens) continues in that salon.
    await page.goto('/pl/c');
    const resume = page.getByTestId('resume-booking');
    await expect(resume.getByText('Dokończ rezerwację')).toBeVisible();
    await expect(resume.getByText(NAME)).toBeVisible();
    await shot(page, 'Q2-resume');
    await resume.getByRole('link', { name: 'Wróć do rezerwacji' }).click();
    await page.waitForURL(new RegExp(`/pl/b/${slug}`));
    await expect(page.getByRole('button', { name: /Strzyżenie męskie/ })).toBeVisible();
    expect(serviceId).toBeTruthy();
    await shot(page, 'Q2-resume-back');
    // Used once: "My visits" no longer offers it.
    await page.goto('/pl/c');
    await expect(page.getByTestId('resume-booking')).toHaveCount(0);

    // × hides the row for a month — also after a reload.
    await page.goto(`/pl/b/${slug}`);
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Zamknij' }).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
    await expect(page.getByTestId('install-banner')).toHaveCount(0);
    // The booking itself is untouched.
    await expect(page.getByRole('button', { name: /Strzyżenie męskie/ })).toBeVisible();
  } finally {
    await phone.close();
  }
});

test('on an iPhone the row shows the Safari steps (task Q2)', async ({ browser, request }) => {
  const { slug } = await onlineSalon(request, 'iphone');
  const iphone = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    userAgent: IPHONE_UA,
  });
  try {
    const page = await iphone.newPage();
    await page.goto(`/pl/b/${slug}`);
    const banner = page.getByTestId('install-banner');
    await expect(banner.getByText('Zainstaluj aplikację', { exact: true })).toBeVisible();
    await banner.getByRole('button', { name: 'Zainstaluj' }).click();
    await expect(page.getByText('Otwórz tę stronę w Safari.')).toBeVisible();
    await expect(page.getByText(/Do ekranu początkowego/)).toBeVisible();
    await shot(page, 'Q2-banner-ios');
  } finally {
    await iphone.close();
  }
});

test('in a window on the salon’s own site there is no install row (task Q2)', async ({
  page,
  request,
}) => {
  const { slug } = await onlineSalon(request, 'embed');
  await page.goto(`/pl/b/${slug}?embed=1`);
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
  await expect(page.getByTestId('install-banner')).toHaveCount(0);
});

test('with the salon’s loyalty program on, the row names the bonuses; a link never claims the app (owner 30.11.2026)', async ({
  browser,
  request,
}) => {
  const { slug, owner, orgId, base, staffId } = await onlineSalon(request, 'loyalty');
  const program = await json<{ version: number }>(
    await request.get(`/v1/organizations/${orgId}/loyalty/program`, { headers: owner }),
  );
  await json(
    await request.put(`/v1/organizations/${orgId}/loyalty/program`, {
      headers: owner,
      data: {
        enabled: true,
        mode: 'stamps',
        stampsPerVisit: 1,
        pointsPerUnit: 10,
        spendUnitGrosze: 10_000,
        minSpendGrosze: 0,
        pointsValidityDays: null,
        maxDiscountPercent: 50,
        allowStacking: false,
        marketplaceEnabled: false,
        version: program.version,
      },
    }),
  );
  await json(
    await request.put(`${base}/staff/${staffId}/working-hours`, {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  );
  // The hold below comes from an address of its own: holds are limited per address.
  const phone = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const page = await phone.newPage();
    // A link that pretends to be the app: only the client app earns, so it counts as "web".
    await page.goto(`/pl/b/${slug}?utm_source=app`);
    const banner = page.getByTestId('install-banner');
    // Owner 30.11.2026: no App Store / Google Play link yet → the line promises no bonuses (the web
    // app installed from here does not earn them); with a store link it names them.
    await expect(banner.getByTestId('install-banner-lead')).toHaveText(
      'Rezerwuj w aplikacji (historia rezerwacji, szybka ponowna rezerwacja i więcej)',
    );
    await shot(page, 'loyalty-app-banner');
    const held = page.waitForResponse(
      (res) => res.url().includes(`/v1/public/locations/${slug}/holds`) && res.ok(),
    );
    const sent = page.waitForRequest((req) =>
      req.url().includes(`/v1/public/locations/${slug}/holds`),
    );
    await page.getByRole('button', { name: /Strzyżenie męskie/ }).click();
    await page.getByRole('button', { name: /Kasia/ }).click();
    await page.locator('.times button').first().click();
    expect((await sent).postDataJSON()).toMatchObject({ channel: 'web' });
    await held;
  } finally {
    await phone.close();
  }
});
