import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { guestWords } from '../../mobile-client/src/screens/booking/guestWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { enterGuestCode, fillGuestDetails, sendGuestCode } from './guest-booking';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const words = guestWords.pl;
const anna = { name: 'Anna Nowak', phone: '600 100 200', email: 'anna@example.com' };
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
    test('a guest picks the time first and the code books the visit', async ({ page }, info) => {
      const shot = (name: string) =>
        page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
      const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
        mood: true,
        note: true,
        drinks: [],
      });
      // Nobody is signed in until the code.
      await page.addInitScript(() => {
        if (sessionStorage.getItem('opened')) return;
        sessionStorage.setItem('opened', 'yes');
        localStorage.removeItem('beauty.client.session');
      });
      const steps: string[] = [];
      await page.route('**/booking-events', (r) => {
        const body = r.request().postDataJSON();
        expect(Object.keys(body).sort()).toEqual(['attemptId', 'source', 'step']);
        steps.push(body.step);
        return r.fulfill({ status: 204 });
      });
      const codes: unknown[] = [];
      await page.route('**/v1/public/holds/nz/code', (r) => {
        codes.push(r.request().postDataJSON());
        return r.fulfill({ json: { codeExpiresAt: slot.date + 'T07:10:00Z' } });
      });
      const confirmations: { code: string }[] = [];
      await page.route('**/v1/public/holds/nz/confirm', (r) => {
        const body = r.request().postDataJSON();
        confirmations.push(body);
        if (body.code !== '123456')
          return r.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'code', message: '4 attempts left' }],
              },
            },
          });
        return r.fulfill({
          json: {
            manageToken: 'n17',
            appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
            session: {
              token: 'n17-session',
              person: { id: 'anna', email: anna.email, locale: 'pl' },
            },
          },
        });
      });
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const heading = (name: string) => page.getByRole('heading', { name, exact: true });

      await page.goto(app.url + path);
      await enlargeText(heading(t.book.chooseMaster));
      await expect(page.getByLabel(t.signIn.email, { exact: true })).toHaveCount(0);
      await button(/^Ola,/).click();
      await button(slot.time).click();
      await expectFits(heading(words.lastStep));
      await expect(page.getByText(/^Krok /)).toHaveCount(0);

      // The first mistake is named and nothing is sent.
      await sendGuestCode(page);
      await expect(page.getByLabel(t.book.name, { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      expect(codes).toEqual([]);
      await fillGuestDetails(page, anna);
      await expectFits(page.getByText(words.codeByEmail));
      // The wishes are one row; a guest comes back from them to the details.
      await page.getByTestId('summary-wishes').click();
      await button(t.wishStep.bookingMood.quiet).click();
      await expect(page.getByTestId('summary-wishes')).toContainText(t.wishStep.bookingMood.quiet);
      await expectFits(page.getByTestId('summary-wishes'));
      await shot('n17-details');
      await sendGuestCode(page);

      await expectFits(heading(words.enterCode));
      await expectFits(page.getByText(words.codeBooks));
      expect(codes).toEqual([
        {
          holdToken: 'token',
          name: anna.name,
          phone: '+48600100200',
          email: anna.email,
          locale: 'pl',
          acceptTerms: true,
          marketingConsent: false,
          codeChannel: 'email',
        },
      ]);
      const code = page.getByLabel(t.book.codeTitle, { exact: true });
      await expect(code).toBeFocused();
      await enterGuestCode(page, '11111');
      expect(confirmations).toEqual([]);
      await enterGuestCode(page, '111111');
      await expect(page.getByRole('alert')).toBeVisible();
      await expectFits(page.getByRole('alert'));
      await expect(code).toHaveAttribute('aria-invalid', 'true');
      await shot('n17-wrong-code');
      await enterGuestCode(page, '123456');
      await expect(heading(t.book.doneTitle)).toBeVisible();
      await shot('n17-done');
      expect(confirmations.map((sent) => sent.code)).toEqual(['111111', '123456']);
      expect(confirmations[1]).toMatchObject({
        holdToken: 'token',
        signIn: true,
        clientType: 'mobile',
        wishes: { mood: 'quiet', drink: null, note: null },
      });
      // The same code also signed the client in.
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('beauty.client.session')))
        .toBe('n17-session');
      expect(steps).toEqual(['started', 'times_shown', 'details_opened']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  });
