import { expect, test, type Page } from '@playwright/test';
import { comebackWords } from '../../mobile-business/src/comebackWords';
import { pl as business } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  salon,
  useAuditPreview,
} from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

/** N13 "Pora wrócić" (docs/vibni/bonusy-7-vozvrat.png, in the middle) and its link in the app. */
const shots = process.env.N13_SHOTS;
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);

test.describe('the salon', () => {
  const preview = useAuditPreview();
  const w = comebackWords.pl;
  const m = business.messages;
  for (const [width, twice] of [
    [390, false],
    [320, true],
  ] as const)
    test.describe(`${width}px`, () => {
      test.use({ viewport: { width, height: 1500 }, isMobile: true, locale: 'pl-PL' });
      test('switches the message on, sets when and sees it as the client', async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.route('**/notification-preview', (r) => {
          expect(r.request().postDataJSON()).toEqual({ kind: 'comeback' });
          return r.fulfill({
            json: {
              subject: 'GESTALT BARBERSHOP',
              text: 'Minęły 4 tygodnie. Nazar ma wolne:',
              times: ['wt., 5 sty, 17:15', 'śr., 6 sty, 18:00', 'pt., 8 sty, 16:30'],
            },
          });
        });
        let sent: object | undefined;
        await page.route('**' + auditBase, (r) => {
          if (r.request().method() !== 'PATCH') return r.fallback();
          sent = r.request().postDataJSON();
          return r.fulfill({ json: { ...salon, ...sent, version: 2 } });
        });
        await openAuditSalon(page, preview());
        if (twice)
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        await page.getByRole('tab', { name: business.navigation.more, exact: true }).click();
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        await button(m.open).click();
        await expect(page.getByRole('switch', { name: w.title, exact: true })).not.toBeChecked();
        await button(`${w.title} — ${m.reminderNone}`).click();
        await expect(page.getByRole('switch', { name: w.send, exact: true })).toBeChecked();
        await expect(page.getByText('Minęły 4 tygodnie. Nazar ma wolne:')).toBeVisible();
        for (const text of [w.habit, w.mostValue, w.none])
          await expectAuditTextFits(page.getByText(text, { exact: true }));
        await noSideScroll(page);
        if (shots) await page.screenshot({ path: `${shots}/n13-salon-${width}.png` });
        const check = (name: string) =>
          page.getByRole('checkbox', { name: new RegExp(`^${name}`) });
        await check(w.habit).click();
        await check(w.fixed).click();
        await button(m.save).click();
        await expect(page.getByText(w.choose)).toBeVisible();
        await check(w.fixed).click();
        await button(`${w.fixed}: 42`).click();
        await button(`${w.hours}, ${w.to}: ${w.later}`).click();
        await button(m.save).click();
        await expect(page.getByRole('status').filter({ hasText: m.saved })).toBeVisible();
        expect(sent).toEqual({
          version: salon.version,
          comebackEnabled: true,
          comebackHabit: false,
          comebackDays: 42,
          marketingToHour: 20,
        });
        // The new message takes the old one over.
        await expect(page.getByRole('switch', { name: w.title, exact: true })).toBeChecked();
        await expect(page.getByRole('switch', { name: m.rebookOn, exact: true })).toHaveCount(0);
        if (shots) await page.screenshot({ path: `${shots}/n13-list-${width}.png` });
      });
    });
});

test.describe('the client', () => {
  let app: Awaited<ReturnType<typeof serveApp>>;
  test.beforeAll(async () => {
    app = await serveApp('mobile-client');
  });
  test.afterAll(() => app?.server.close());
  test.use({ viewport: { width: 390, height: 900 }, isMobile: true });

  test('a time of the message is held at once', async ({ page }) => {
    const { path, slot, service, staff } = await mockBookingSteps(page);
    const id = 'bbbbbbbb-bbbb-4444-8888-bbbbbbbbbbbb';
    await page.route('**/v1/public/locations/studio-nz', (r) =>
      r.fulfill({
        json: {
          slug: 'studio-nz',
          name: 'Studio NZ',
          addressLine: 'Marszałkowska 1',
          city: 'Warszawa',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          services: [service],
          categories: [],
          staff: [{ ...staff, id }],
          wishQuestions: { note: false, mood: false, drinks: [] },
        },
      }),
    );
    // The salon already knows the client: nothing is left to ask.
    await page.route('**/v1/client/me/contact', (r) =>
      r.fulfill({
        json: { email: 'anna@example.com', name: 'Anna Nowak', phone: '+48600100200' },
      }),
    );
    const held: object[] = [];
    await page.route('**/v1/public/locations/studio-nz/holds', (r) => {
      held.push(r.request().postDataJSON());
      return r.fallback();
    });
    const start = new Date(slot.start).toISOString();
    await page.goto(`${app.url}${path}&staff=${id}&start=${encodeURIComponent(start)}`);
    await expect.poll(() => held).toMatchObject([{ start, staffId: id }]);
    await expect(page.getByRole('heading', { name: 'Podsumowanie', exact: true })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/n13-client.png` });
  });
});
