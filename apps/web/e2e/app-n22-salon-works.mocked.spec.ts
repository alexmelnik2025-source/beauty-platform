import { expect, test, type Page } from '@playwright/test';
import type { SalonReviews, TeamPortfolio, VisitInvibWork } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { invibWords } from '../../mobile-business/src/screens/invibWords';
import { reportWords } from '../../mobile-business/src/screens/reportWords';
import { worksWords } from '../../mobile-business/src/screens/worksWords';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { fitsScreen, LOOKS, serveDrawnWorks, shot, tappable, textSize } from './drawn-works';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const base = '**' + auditBase;
const words = invibWords.pl;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const work = (n: number, caption: string, state?: 'shown' | 'review' | 'asked') => ({
  id: `p${n}`,
  url: `/v1/public/photos/p${n}`,
  caption,
  serviceName: 'Strzyżenie',
  invib: state ? { id: `w${n}`, state } : null,
});
const person = (
  staffId: string,
  name: string,
  works: TeamPortfolio[number]['works'],
  editable = true,
): TeamPortfolio[number] => ({ staffId, name, photoUrl: null, active: true, editable, works });

async function openWorks(page: Page) {
  await page.goto(preview());
  await openBusinessMenu(page, pl.navigation.settings);
  await button(page, pl.salonProfile.addPhotos).click();
  await page.getByRole('radio', { name: pl.happyHours.staff, exact: true }).click();
}

for (const look of LOOKS)
  test.describe(`N22, N25, N97 in the salon app ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((theme) => {
        localStorage.setItem('beauty.business.theme', theme);
        // The colours belong to a person: "user" of the audit session.
        localStorage.setItem('beauty.business.theme.user', theme);
      }, look.theme);
    });

    test('works of every specialist, a page of each and the own check of the owner', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await serveDrawnWorks(page);
      await page.route(base + '/photos', (route) => route.fulfill({ json: [] }));
      const ola = [
        work(1, 'Taper fade', 'shown'),
        work(2, 'Bob', 'shown'),
        work(3, 'Crop', 'review'),
        work(4, 'Long layers', 'asked'),
      ];
      await page.route(base + '/photos/portfolio', (route) =>
        route.fulfill({
          json: [person('ola', 'Aleksandra Kowalska', ola), person('jan', 'Jan', [])],
        }),
      );
      await page.route(base + '/photos/portfolio/ola', (route) => route.fulfill({ json: ola }));
      const review: boolean[] = [];
      await page.route(base + '/invib/settings', (route) => {
        if (route.request().method() === 'PUT') review.push(route.request().postDataJSON().review);
        return route.fulfill({ json: { review: review.at(-1) ?? true } });
      });
      const approved: string[] = [];
      await page.route(base + '/invib/works/*/approve', (route) => {
        approved.push(route.request().url().split('/').at(-2)!);
        ola[2] = work(3, 'Crop', 'shown');
        return route.fulfill({ status: 204 });
      });
      await openWorks(page);
      const first = button(page, `Aleksandra Kowalska · ${fill(worksWords.pl.count, { n: '4' })}`);
      await textSize(page, look, first);
      const own = page.getByRole('switch', { name: words.check });
      await expect(own).toBeChecked();
      await expect(page.getByText(`InVib: ${words.review}`, { exact: true })).toBeVisible();
      await expect(page.getByText(worksWords.pl.none, { exact: true })).toBeVisible();
      await tappable(first, button(page, `${pl.salonProfile.addWork} · Jan`));
      await fitsScreen(page);
      await page.evaluate(() => scrollTo(0, 0));
      await shot(page, 'n22-salon-works', look);
      await own.click();
      await expect(own).not.toBeChecked();
      expect(review).toEqual([false]);

      await first.click();
      await expect(page.getByRole('heading', { name: 'Aleksandra Kowalska' })).toBeVisible();
      const show = button(page, `${words.show} · Crop`);
      await show.scrollIntoViewIfNeeded();
      await fitsScreen(page);
      await shot(page, 'n25-salon-work-states', look);
      await show.click();
      await expect(show).toHaveCount(0);
      expect(approved).toEqual(['w3']);
    });

    test('a finished visit becomes a work only after a request to the client', async ({ page }) => {
      await installAuditSession(page, 'owner');
      await serveDrawnWorks(page);
      const date = '2027-01-12';
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      const visit = {
        id: 'visit',
        version: 2,
        date,
        time: '11:00',
        start: date + 'T10:00:00Z',
        end: date + 'T10:30:00Z',
        durationMinutes: 30,
        service: { id: 'cut', name: 'Combo', priceGrosze: 8000, durationMinutes: 30 },
        priceGrosze: 8000,
        discountGrosze: 0,
        staff: { id: 'staff', displayName: 'Ola' },
        customer: { id: 'anna', name: 'Anna' },
        status: 'completed',
        paidAt: date + 'T11:00:00Z',
        paymentMethod: 'card',
        tipGrosze: 0,
      };
      const path = base + '/appointments/visit';
      const reply = (url: string, json: unknown) =>
        page.route(url, (route) => route.fulfill({ json }));
      await reply(base + '/calendar?*', {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      });
      await reply(path, visit);
      await reply(path + '/photos', { items: [] });
      await reply(path + '/products', { sales: [], totalGrosze: 0 });
      await reply(base + '/products', { products: [] });
      await reply(path + '/reservations', { reservations: [], toHandGrosze: 0 });
      let answer: VisitInvibWork = { work: null, canAdd: true, why: null };
      await page.route(path + '/invib', (route) => route.fulfill({ json: answer }));
      const sent: string[] = [];
      await page.route(path + '/invib/photo', (route) => {
        sent.push(route.request().headers()['content-type']!);
        answer = {
          canAdd: true,
          why: null,
          work: {
            id: 'w1',
            state: 'draft',
            style: null,
            traits: [],
            url: '/v1/public/photos/p1?exp=1&sig=1',
            beforeUrl: null,
            askedAt: null,
            answeredAt: null,
          },
        };
        return route.fulfill({ json: answer });
      });
      await reply('**/v1/public/invib/styles?*', {
        styles: [
          { key: 'taper_fade', name: 'Taper fade' },
          { key: 'low_taper_fade', name: 'Low taper fade' },
          { key: 'buzz_cut', name: 'Buzz cut' },
        ],
        traits: [
          { key: 'curly', name: 'Kręcone' },
          { key: 'straight', name: 'Proste' },
          { key: 'short', name: 'Krótkie' },
          { key: 'medium', name: 'Średnie' },
          { key: 'long', name: 'Długie' },
        ],
      });
      const asked: unknown[] = [];
      await page.route(path + '/invib/ask', (route) => {
        asked.push(route.request().postDataJSON());
        answer = {
          work: { ...answer.work!, state: 'asked', style: 'taper_fade' },
          canAdd: false,
          why: 'exists',
        };
        return route.fulfill({ json: answer });
      });

      await openAuditSalon(page, preview());
      await page.getByRole('button', { name: /Anna · Combo/ }).click();
      const offer = page.getByRole('heading', { name: words.offer });
      await textSize(page, look, offer);
      await tappable(button(page, words.take), button(page, words.gallery));
      await offer.scrollIntoViewIfNeeded();
      await fitsScreen(page);
      await shot(page, 'n25-visit-offer', look);

      const chooser = page.waitForEvent('filechooser');
      await button(page, words.gallery).click();
      await (await chooser).setFiles({ name: 'work.png', mimeType: 'image/png', buffer: PNG });
      await expect(page.getByRole('heading', { name: words.title })).toBeVisible();
      expect(sent).toEqual(['image/png']);
      await expect(button(page, words.send)).toBeDisabled();
      await shot(page, 'n25-new-work', look);
      await page.getByLabel(words.style, { exact: true }).fill('taper');
      await button(page, 'Taper fade').click();
      for (const trait of ['Kręcone', 'Krótkie', 'Średnie', 'Długie'])
        await button(page, trait).click();
      await expect(button(page, 'Proste')).toBeDisabled();
      await button(page, words.send).scrollIntoViewIfNeeded();
      await fitsScreen(page);
      await shot(page, 'n25-new-work-style', look);
      await button(page, words.send).click();
      await expect(page.getByText(words.asked, { exact: true })).toBeVisible();
      expect(asked).toEqual([
        { style: 'taper_fade', traits: ['curly', 'short', 'medium', 'long'] },
      ]);
      await page.getByText(words.asked, { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, 'n25-visit-asked', look);
    });

    test('N97: a complaint about a review', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const list = {
        enabled: true,
        count: 1,
        average: 1,
        stars: [1, 0, 0, 0, 0],
        unanswered: 1,
        staff: [],
        services: [],
        nextBefore: null,
        items: [
          {
            id: 'bad',
            rating: 1,
            customerName: 'Ewa',
            customerId: 'ewa',
            appointmentId: 'visit',
            staffId: 'staff',
            staffName: 'Ola',
            serviceName: 'Strzyżenie',
            text: 'Kupujcie buty na innej stronie',
            createdAt: '2027-01-10T10:00:00Z',
            updatedAt: '2027-01-10T10:00:00Z',
            visitDate: '2027-01-10',
            reply: null,
            replyAt: null,
            hidden: false,
          },
        ],
      } as unknown as SalonReviews;
      await page.route(base + '/reviews', (route) => route.fulfill({ json: list }));
      await page.route(base + '/review-settings', (route) =>
        route.fulfill({ json: { enabled: true, requestHours: 24, version: 3 } }),
      );
      const reports: unknown[] = [];
      await page.route(base + '/reports', (route) => {
        reports.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      });
      await page.goto(preview());
      await openBusinessMenu(page, pl.reviews.open);
      const w = reportWords.pl;
      await textSize(page, look, page.getByText('Kupujcie buty na innej stronie'));
      await tappable(button(page, w.report));
      await button(page, w.report).click();
      await expect(button(page, w.send)).toBeDisabled();
      await button(page, w.reasons.spam).click();
      await fitsScreen(page);
      await shot(page, 'n97-salon-report', look);
      await button(page, w.send).click();
      await expect(page.getByText(w.sent, { exact: true })).toBeVisible();
      expect(reports).toEqual([{ reviewId: 'bad', reason: 'spam' }]);
    });
  });
