import { expect, test, type Page } from '@playwright/test';
import type { InvibWork } from '../../mobile-client/src/api';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { consentWords } from '../../mobile-client/src/screens/invib/consentWords';
import { invibWords } from '../../mobile-client/src/screens/invib/invibWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { reportWords } from '../../mobile-client/src/screens/reportWords';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab } from './client-tabs';
import { fitsScreen, LOOKS, serveDrawnWorks, shot, tappable, textSize } from './drawn-works';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const words = invibWords.pl;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const picture = (n: number) => ({
  id: `w${n}`,
  smallUrl: `/v1/public/photos/p${n}?copy=small`,
  width: 800,
  height: [1000, 1200, 800, 1066][n % 4]!,
});

/** The feed, a work and everything a booking needs; what was asked is returned. */
async function mockInvib(page: Page, more: Partial<InvibWork> = {}) {
  const booking = await mockBookingSteps(page, '11:00', { note: false, mood: false, drinks: [] });
  await serveDrawnWorks(page);
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const feeds: Record<string, string>[] = [];
  await page.route('**/v1/public/invib?*', (route) => {
    const query = Object.fromEntries(new URL(route.request().url()).searchParams);
    feeds.push(query);
    if (query.city === 'Radom') return route.fulfill({ json: { items: [], next: null } });
    const from = query.cursor ? 20 : 0;
    return route.fulfill({
      json: {
        items: Array.from({ length: 20 }, (_, i) => picture(from + i + 1)),
        next: query.cursor ? null : 'more',
      },
    });
  });
  await page.route('**/v1/public/invib/styles?*', (route) =>
    route.fulfill({
      json: {
        styles: [
          { key: 'taper_fade', name: 'Taper fade' },
          { key: 'low_taper_fade', name: 'Low taper fade' },
        ],
        traits: [],
      },
    }),
  );
  await page.route('**/v1/public/invib/w*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const n = Number(id.slice(1));
    return route.fulfill({
      json: {
        ...picture(n),
        photoId: `p${n}`,
        url: `/v1/public/photos/p${n}`,
        beforeUrl: `/v1/public/photos/before${n + 1}`,
        style: { key: 'taper_fade', name: 'Taper fade' },
        traits: [],
        service: {
          id: booking.service.id,
          name: booking.service.name,
          durationMinutes: 30,
          priceGrosze: 8000,
        },
        specialist: {
          id: 'Ola',
          handle: 'ola',
          name: 'Ola',
          photoUrl: null,
          rating: 4.8,
          reviewCount: 5,
        },
        salon: {
          slug: 'studio-nz',
          name: 'Studio NZ',
          city: 'Warszawa',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          distanceKm: null,
        },
        others: [picture(31), picture(32), picture(33), picture(34)],
        similar: [35, 36, 37].map((i) => ({
          ...picture(i),
          specialistName: 'Aleksandra',
          priceGrosze: 9000,
          currency: 'PLN',
        })),
        ...more,
      } satisfies InvibWork,
    });
  });
  return { ...booking, feeds };
}

async function openInvib(page: Page) {
  await page.goto(app.url);
  await button(page, homeWords('pl').search).click();
  await button(page, 'InVib').click();
  await expect(button(page, 'InVib 1')).toBeVisible();
}

for (const look of LOOKS)
  test.describe(`N24 ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(({ page }) =>
      page.addInitScript((theme) => localStorage.setItem('beauty.client.theme', theme), look.theme),
    );

    test('photos only, a style and a city narrow them, more come while scrolling', async ({
      page,
    }) => {
      const { feeds } = await mockInvib(page);
      await openInvib(page);
      await textSize(page, look, button(page, 'InVib'));
      await expect(button(page, 'InVib')).toHaveAttribute('aria-pressed', 'true');
      await tappable(button(page, t.catalog.viewList), button(page, t.catalog.viewMap));
      await fitsScreen(page);
      // No names and no prices in the feed (owner 02.01.2027).
      for (const text of ['Ola', 'Studio NZ', /\d\szł/]) {
        await expect(page.getByText(text)).toHaveCount(0);
      }
      await shot(page, 'n24-invib-feed', look);

      const grid = button(page, 'InVib 1');
      await grid.hover();
      await expect
        .poll(async () => {
          await page.mouse.wheel(0, 1500);
          return feeds.some((query) => query.cursor === 'more');
        })
        .toBe(true);

      const search = page.getByLabel(words.search, { exact: true });
      await search.fill('tap');
      await button(page, 'Low taper fade').click();
      await expect.poll(() => feeds.at(-1)).toMatchObject({ style: 'low_taper_fade' });
      await expect(button(page, 'Low taper fade 1')).toBeVisible();
      await fitsScreen(page);
      await shot(page, 'n24-invib-style', look);
    });

    test('a work leads to a booking of its author, with the photo as an example', async ({
      page,
    }) => {
      const { slot, service, staff } = await mockInvib(page);
      await page.route('**/v1/public/locations/studio-nz/holds', (route) =>
        route.fulfill({
          json: {
            ...slot,
            staffId: 'Ola',
            holdId: 'nz',
            holdToken: 'token',
            expiresAt: slot.date + 'T07:10:00Z',
            staffName: 'Ola',
            serviceName: service.name,
            currency: 'PLN',
            priceGrosze: 8000,
            listPriceGrosze: null,
          },
        }),
      );
      const confirmed: Record<string, unknown>[] = [];
      await page.route('**/v1/client/holds/nz/confirm', (route) => {
        confirmed.push(route.request().postDataJSON());
        return route.fulfill({
          json: {
            appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
            manageToken: 'n24',
          },
        });
      });
      await openInvib(page);
      await button(page, 'InVib 2').click();
      const title = page.getByRole('heading', { name: 'Taper fade', exact: true });
      await textSize(page, look, title);
      await expect(page.getByText(/^80\szł$/)).toBeVisible();
      await fitsScreen(page);
      await shot(page, 'n24-work', look);
      const before = button(page, words.before);
      await tappable(before);
      await before.click();
      await expect(
        page.getByRole('img', { name: `Taper fade, ${words.before}`, exact: true }).first(),
      ).toBeVisible();
      await expect(button(page, `${fill(words.others, { name: 'Ola' })}, 4`)).toBeAttached();
      await page.getByRole('heading', { name: words.similar }).scrollIntoViewIfNeeded();
      await fitsScreen(page);
      await shot(page, 'n24-work-similar', look);

      await button(page, t.salon.book).click();
      await button(page, slot.time).click();
      await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
      await page.getByLabel(t.book.phone, { exact: true }).fill('600100200');
      await button(page, t.book.next).click();
      await expect(page.getByText(words.like, { exact: true })).toBeVisible();
      await page.getByText(words.like, { exact: true }).scrollIntoViewIfNeeded();
      await fitsScreen(page);
      await tappable(button(page, new RegExp(`: ${words.like}$`)));
      await shot(page, 'n24-booking-example', look);
      await button(page, t.book.reserve).click();
      await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
      expect(confirmed).toEqual([expect.objectContaining({ invibWorkId: 'w2' })]);
    });

    test('N97: a complaint about a work', async ({ page }) => {
      await mockInvib(page);
      const reports: unknown[] = [];
      await page.route('**/v1/client/reports', (route) => {
        reports.push(route.request().postDataJSON());
        return reports.length === 1 ? route.abort() : route.fulfill({ status: 204 });
      });
      await openInvib(page);
      await button(page, 'InVib 1').click();
      const w = reportWords.pl;
      await textSize(page, look, page.getByRole('heading', { name: 'Taper fade', exact: true }));
      await button(page, w.report).click();
      const form = page.getByRole('dialog', { name: w.report });
      await expect(form.getByRole('button', { name: w.send })).toBeDisabled();
      await form.getByRole('button', { name: w.reasons.no_consent, exact: true }).click();
      await form.getByLabel(w.details, { exact: true }).fill('To ja na zdjęciu');
      await fitsScreen(page);
      await shot(page, 'n97-client-report', look);
      await form.getByRole('button', { name: w.send }).click();
      await expect(form.getByRole('alert')).toContainText(t.error.network);
      await form.getByRole('button', { name: w.send }).click();
      await expect(form.getByRole('status')).toHaveText(w.sent);
      expect(reports[1]).toEqual({ photoId: 'p1', reason: 'no_consent', text: 'To ja na zdjęciu' });
    });

    test('N25: a client agrees to a photo and takes the consent back', async ({ page }) => {
      await mockInvib(page);
      const w = consentWords.pl;
      let state = 'asked';
      const answers: unknown[] = [];
      await page.route('**/v1/client/invib', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: 'w1',
                state,
                url: '/v1/public/photos/p1?exp=1&sig=1',
                beforeUrl: null,
                specialistName: 'Ola',
                salonName: 'Studio NZ',
                serviceName: 'Strzyżenie',
                visitDate: '2027-01-10',
                askedAt: '2027-01-10T12:00:00Z',
                answeredAt: null,
              },
            ],
          },
        }),
      );
      await page.route('**/v1/client/invib/w1/consent', (route) => {
        const { agree } = route.request().postDataJSON();
        answers.push(agree);
        state = agree ? 'given' : 'withdrawn';
        return route.fulfill({ status: 204 });
      });
      await page.goto(app.url);
      await openClientTab(page, 'profile');
      const consents = button(page, t.discovery.settings);
      await textSize(page, look, consents);
      await consents.click();
      await button(page, w.title).click();
      await button(page, new RegExp(`^Ola, .*${w.asked}$`)).click();
      await expect(
        page.getByRole('heading', { name: fill(w.asks, { name: 'Ola' }) }),
      ).toBeVisible();
      await expect(page.getByText(w.what, { exact: true })).toBeVisible();
      await tappable(button(page, w.no), button(page, w.agree));
      await fitsScreen(page);
      await page
        .getByRole('heading', { name: fill(w.asks, { name: 'Ola' }) })
        .scrollIntoViewIfNeeded();
      await shot(page, 'n25-consent', look);
      await button(page, w.agree).click();
      await button(page, new RegExp(`^Ola, .*${w.given}$`)).click();
      await button(page, w.takeBack).click();
      await expect(button(page, new RegExp(`^Ola, .*${w.withdrawn}$`))).toBeVisible();
      await fitsScreen(page);
      expect(answers).toEqual([true, false]);
    });
  });
