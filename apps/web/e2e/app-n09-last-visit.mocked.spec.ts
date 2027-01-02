import { expect, test } from '@playwright/test';
import type { LastVisit } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { lastVisitWords } from '../../mobile-business/src/screens/lastVisitWords';
import { installAuditSession, useAuditPreview } from './audit-business';
import { fitsScreen, LOOKS, shot, textSize } from './drawn-works';
import { finishedVisit, openVisit, serveVisit, visitPath } from './drawn-visit';

const preview = useAuditPreview();
const visit = {
  ...finishedVisit,
  status: 'confirmed',
  paidAt: null,
  paymentMethod: null,
  start: '2027-01-12T13:00:00Z',
  end: '2027-01-12T13:30:00Z',
  time: '14:00',
  wishes: { mood: 'quiet' },
};
const last: LastVisit = {
  lastVisit: {
    start: '2026-12-08T10:00:00Z',
    date: '2026-12-08',
    service: { id: 'cut', name: 'Strzyżenie krótkie' },
    staff: { id: 'ola', displayName: 'Aleksandra Kowalska' },
    note: 'Końcówki 3 cm, warstwy od brody. Nie skracać grzywki.',
    usedProducts: [
      { id: 'p1', name: 'Krem do loków' },
      { id: 'p2', name: 'Spray z solą morską' },
    ],
    rhythmDays: 28,
    wishes: { mood: 'quiet', drink: 'coffee', note: 'Kawa z mlekiem owsianym' },
  },
};

for (const look of LOOKS)
  test.describe(`N09 on the card of a visit ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((theme) => {
        localStorage.setItem('beauty.business.theme', theme);
        localStorage.setItem('beauty.business.theme.user', theme);
      }, look.theme);
      await installAuditSession(page, 'owner');
    });

    test('the previous visit is at the top, before the client', async ({ page }) => {
      await serveVisit(page, () => visit);
      await page.route(visitPath + '/last-visit', (route) => route.fulfill({ json: last }));
      await openVisit(page, preview());
      const title = page.getByRole('heading', { name: lastVisitWords.pl, exact: true });
      await textSize(page, look, title);
      await expect(page.getByText(last.lastVisit!.note!, { exact: true })).toBeVisible();
      await expect(page.getByText(/Krem do loków, Spray z solą morską/)).toBeVisible();
      const client = page.getByRole('button', { name: `${pl.clients.card}: Anna` });
      expect((await title.boundingBox())!.y).toBeLessThan((await client.boundingBox())!.y);
      // Said once: today's wishes are already on the card.
      await expect(page.getByText(new RegExp(pl.visit.mood.quiet))).toHaveCount(1);
      await fitsScreen(page);
      await shot(page, 'n09-last-visit', look);
    });

    test('without an earlier visit there is no block', async ({ page }) => {
      await serveVisit(page, () => ({ ...visit, firstVisit: true }));
      const read = page.waitForResponse(visitPath + '/last-visit');
      await openVisit(page, preview());
      await read;
      await expect(page.getByText(pl.visit.firstVisit, { exact: true })).toBeVisible();
      await expect(page.getByTestId('last-visit')).toHaveCount(0);
      await expect(page.getByText(lastVisitWords.pl, { exact: true })).toHaveCount(0);
      await fitsScreen(page);
    });
  });
