import { expect, test } from '@playwright/test';
import type { SpecialistPage } from '../../mobile-client/src/api';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { specialistWords } from '../../mobile-client/src/screens/specialistWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const words = specialistWords.pl;
const url = '**/v1/public/locations/studio-nz/specialists/ola';
const name = 'Aleksandra Katarzyna Nowak-Kowalska';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const time = (date: string, clock: string) => ({
  date,
  time: clock,
  start: date + 'T' + clock + ':00+01:00',
  priceGrosze: 8000,
  discountPercent: null,
});

function specialist(serviceId: string): SpecialistPage {
  const today = '2027-01-12';
  return {
    staffId: 'Ola',
    handle: 'ola',
    name,
    bookable: true,
    today,
    salon: {
      slug: 'studio-nz',
      name: 'Studio NZ',
      addressLine: 'Marszałkowska 1',
      city: 'Warszawa',
      postalCode: '00-001',
      state: null,
      phone: null,
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      photoUrl: null,
    },
    profile: {
      photoUrl: null,
      bio: 'Strzyżenia klasyczne i nowoczesne. Dwanaście lat przy fotelu.',
      languages: ['pl', 'uk'],
      specialties: ['barber'],
      customSpecialty: null,
      skills: [],
      rating: 4.9,
      reviewCount: 2,
      works: [{ id: 'w', url: '/v1/public/photos/w', caption: 'Fade', serviceName: 'Strzyżenie' }],
      services: [
        {
          id: serviceId,
          name: 'Strzyżenie z modelowaniem i pielęgnacją',
          description: 'Mycie, strzyżenie i układanie włosów.',
          photoUrl: null,
          priceGrosze: 8000,
          durationMinutes: 45,
        },
      ],
    },
    timesFor: serviceId,
    times: [time(today, '17:15'), time(today, '18:00'), time('2027-01-13', '10:00')],
    timesCheckedUntil: '2027-02-12',
    others: [],
  } as SpecialistPage;
}

for (const theme of ['Classic', 'Midnight'] as const)
  test.describe(theme, () => {
    test.use({ viewport: { width: 320, height: 750 }, isMobile: true, locale: 'pl' });
    test.beforeEach(({ page }) =>
      page.addInitScript((name) => localStorage.setItem('beauty.client.theme', name), theme),
    );

    test('the link opens the specialist, and one of their times goes straight to booking', async ({
      page,
    }, info) => {
      const { slot, service } = await mockBookingSteps(page, '17:15', {
        mood: false,
        note: false,
        drinks: [],
      });
      const found = specialist(service.id);
      let broken = true;
      await page.route(url, (r) =>
        broken ? r.abort('connectionreset') : r.fulfill({ json: found }),
      );
      await page.route('**/v1/public/photos/w', (r) =>
        r.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>',
        }),
      );
      const asked: (string | null)[] = [];
      await page.route('**/v1/public/locations/studio-nz/reviews*', (r) => {
        asked.push(new URL(r.request().url()).searchParams.get('staffId'));
        return r.fulfill({
          json: {
            enabled: true,
            count: 2,
            average: 4.9,
            stars: [0, 0, 0, 0, 2],
            staff: [],
            items: [
              {
                id: 'r1',
                rating: 5,
                text: 'Bardzo staranne strzyżenie, polecam każdemu.',
                createdAt: '2026-12-01T10:00:00Z',
              },
            ],
            nextBefore: null,
          },
        });
      });
      const holds: { start: string; staffId: string; serviceId: string }[] = [];
      await page.route('**/v1/public/locations/studio-nz/holds', (r) => {
        holds.push(r.request().postDataJSON());
        return r.fallback();
      });
      const button = (label: string | RegExp) =>
        page.getByRole('button', { name: label, exact: true });
      await page.goto(app.url + '/pl/b/studio-nz/ola');
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      broken = false;
      await button(t.retry).click();
      const heading = page.getByRole('heading', { name, exact: true });
      await enlargeText(heading);
      await expectFits(heading);
      await expectFits(page.getByText(found.profile!.bio!));
      await expectFits(page.getByText(/^Strzyżenie z modelowaniem i pielęgnacją$/));
      // Their own price, not "from" the cheapest in the salon.
      await expectFits(page.getByText(/^80\s*zł · 45 min$/));
      await expectFits(page.getByText('Bardzo staranne strzyżenie, polecam każdemu.'));
      const evening = button(new RegExp('^' + name + ', .*, 17:15, 80'));
      await expectFits(evening);
      const book = button(t.salon.book + ': ' + name);
      await expect(book).toBeInViewport({ ratio: 0.99 });
      expect(new Set(asked)).toEqual(new Set(['Ola']));
      await page.screenshot({ path: info.outputPath('n21-top.png') });
      await page.getByText('Bardzo staranne strzyżenie, polecam każdemu.').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('n21-bottom.png') });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

      await evening.click();
      // The account has no name or phone yet: they are asked before the summary.
      await expect(page.getByRole('heading', { name: t.book.yourVisit })).toBeVisible();
      expect(holds).toEqual([
        expect.objectContaining({ serviceId: service.id, staffId: 'Ola', start: slot.start }),
      ]);
    });

    test('a specialist who left names the others and the salon', async ({ page }, info) => {
      const { service, staff } = await mockBookingSteps(page);
      await page.route('**/v1/public/locations/studio-nz', (r) =>
        r.fulfill({
          json: {
            slug: 'studio-nz',
            name: 'Studio NZ',
            city: 'Warszawa',
            currency: 'PLN',
            timezone: 'Europe/Warsaw',
            services: [service],
            categories: [],
            languages: [],
            photos: [],
            openingHours: [],
            todayHours: { date: '2027-01-12', intervals: [] },
            staff: [staff],
          },
        }),
      );
      const found = {
        ...specialist(service.id),
        bookable: false,
        profile: null,
        timesFor: null,
        times: [],
        others: [
          {
            staffId: 'Jan',
            handle: 'jan',
            name: 'Jan',
            photoUrl: null,
            specialties: [],
            customSpecialty: null,
            rating: 4.8,
            reviewCount: 30,
            service: { id: service.id, name: service.name, durationMinutes: 30, priceGrosze: 8000 },
            times: [time('2027-01-12', '12:00')],
          },
        ],
      };
      await page.route(url, (r) => r.fulfill({ json: found }));
      await page.goto(app.url + '/pl/b/studio-nz/ola');
      const heading = page.getByRole('heading', { name: fill(words.gone, { name }) });
      await enlargeText(heading);
      await expectFits(heading);
      await expectFits(page.getByText(fill(words.goneLead, { salon: 'Studio NZ' })));
      await expectFits(page.getByRole('button', { name: /^Jan, .*, 12:00, 80/ }));
      await page.screenshot({ path: info.outputPath('n21-gone.png') });
      await page.getByRole('button', { name: words.seeSalon, exact: true }).click();
      await expect(page.getByRole('tab', { name: t.salon.servicesTab, exact: true })).toBeVisible();
    });
  });
