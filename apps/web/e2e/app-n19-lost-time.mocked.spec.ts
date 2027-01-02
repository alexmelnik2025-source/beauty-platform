import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import type { TimeAlternatives } from '../../mobile-client/src/api';
import { lostWords } from '../../mobile-client/src/screens/booking/lostWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const words = lostWords.pl;
const base = '**/v1/public/locations/studio-nz';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const theme of ['Classic', 'Midnight'] as const)
  test.describe(theme, () => {
    test.use({ viewport: { width: 320, height: 750 }, isMobile: true, locale: 'pl' });
    test.beforeEach(({ page }) =>
      page.addInitScript((name) => localStorage.setItem('beauty.client.theme', name), theme),
    );
    test('a taken time offers the nearest ones, the same hour with others and a notice', async ({
      page,
    }, info) => {
      const shot = (name: string) =>
        page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
      const { path, slot, service } = await mockBookingSteps(page, '11:00', {
        mood: false,
        note: false,
        drinks: [],
      });
      const at = (time: string) => ({
        date: slot.date,
        time,
        start: slot.date + 'T' + time + ':00+01:00',
        priceGrosze: 8000,
        discountPercent: null,
      });
      const other = 'Aleksandra Katarzyna Nowak-Kowalska';
      const found: TimeAlternatives = {
        today: slot.date,
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        lost: { start: slot.start, date: slot.date, time: slot.time },
        stillFree: false,
        nearest: ['10:15', '11:45', '12:30'].map((time, i) => ({
          ...at(time),
          discountPercent: i === 2 ? 20 : null,
          staffId: 'Ola',
          staffName: 'Ola',
          durationMinutes: 30,
        })),
        sameHour: [other, 'Jan'].map((name) => ({
          staffId: name === other ? 'aleksandra' : name,
          handle: 'x',
          name,
          photoUrl: null,
          specialties: [],
          customSpecialty: null,
          rating: 4.9,
          reviewCount: 12,
          service: { id: service.id, name: service.name, durationMinutes: 30, priceGrosze: 9500 },
          times: [{ ...at('11:00'), priceGrosze: 9500 }],
        })),
      };
      const asked: unknown[] = [];
      await page.route(base + '/alternatives', (r) => {
        asked.push(r.request().postDataJSON());
        return r.fulfill({ json: found });
      });
      const holds: { start: string; staffId?: string }[] = [];
      await page.route(base + '/holds', (r) => {
        const body = r.request().postDataJSON();
        holds.push(body);
        if (holds.length === 1)
          return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
        return r.fulfill({
          json: {
            ...at('11:00'),
            holdId: 'nz',
            holdToken: 'token',
            expiresAt: slot.date + 'T07:10:00Z',
            staffId: body.staffId,
            staffName: other,
            serviceName: service.name,
            currency: 'PLN',
            priceGrosze: 9500,
            listPriceGrosze: null,
          },
        });
      });
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });
      await page.goto(app.url + path);
      await enlargeText(heading(t.book.chooseMaster));
      await button(/^Ola,/).click();
      await button(slot.time).click();
      await expectFits(heading(words.title));
      expect(asked).toEqual([{ serviceId: service.id, staffId: 'Ola', start: slot.start }]);
      await expectFits(heading(fill(words.sameDay, { name: 'Ola' })));
      await expectFits(heading(fill(words.others, { time: '11:00' })));
      for (const time of ['10:15', '11:45', '12:30'])
        await expectFits(button(new RegExp(', ' + time + ', Ola, 80')));
      await expectFits(page.getByText(other, { exact: true }));
      await expectFits(button(new RegExp('^' + other + ', 11:00, 95')));
      await expectFits(page.getByText(fill(words.only, { name: 'Ola', time: '11:00' })));
      await expect(page.getByTestId('booking-step-footer')).toHaveCount(0);
      // Nothing is taken instead of the client's choice.
      expect(holds).toHaveLength(1);
      await shot('n19-taken');

      await button(words.notify).click();
      const panel = page.getByRole('region', { name: t.waitlist.title });
      await expect(panel).toBeVisible();
      await shot('n19-notify');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

      await button(new RegExp('^' + other + ', 11:00, 95')).click();
      await expect(heading(t.book.yourVisit)).toBeVisible();
      await expectFits(page.getByText(new RegExp('Strzyżenie · ' + other)));
      expect(holds[1]).toMatchObject({ staffId: 'aleksandra', start: slot.start });
    });
  });

test('all times stay one tap away, and a failed suggestion leaves the list with its message', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 750 });
  const { path, slot } = await mockBookingSteps(page);
  const taken = (code: string) => (r: Parameters<Parameters<typeof page.route>[1]>[0]) =>
    r.fulfill({ status: 409, json: { error: { code } } });
  await page.route(base + '/holds', taken('SLOT_TAKEN'));
  let works = true;
  await page.route(base + '/alternatives', (r) =>
    works
      ? r.fulfill({
          json: {
            today: slot.date,
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            lost: { start: slot.start, date: slot.date, time: slot.time },
            stillFree: false,
            nearest: [],
            sameHour: [],
          },
        })
      : r.fulfill({ status: 500, json: {} }),
  );
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url + path);
  await button(/^Ola,/).click();
  await button(slot.time).click();
  await expect(page.getByRole('heading', { name: words.title })).toBeVisible();
  await button(words.all).click();
  await expect(page.getByRole('heading', { name: t.book.pickTime })).toBeVisible();
  works = false;
  await button(slot.time).click();
  await expect(page.getByRole('alert')).toContainText(t.visit.slotTaken);
  await expect(page.getByRole('heading', { name: t.book.pickTime })).toBeVisible();
});
