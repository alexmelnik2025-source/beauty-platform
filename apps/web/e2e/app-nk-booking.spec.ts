import { expect, test, type Route } from '@playwright/test';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-client/src/locales/pl';
import { en } from '../../mobile-client/src/locales/en';
import { ru } from '../../mobile-client/src/locales/ru';
import { uk } from '../../mobile-client/src/locales/uk';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 750 } });

for (const [locale, t] of Object.entries({ pl, en, ru, uk })) {
  test.describe(locale, () => {
    test.use({ locale });
    test('resumes the selected specialist and remembers contact and salon consent', async ({
      page,
    }) => {
      const serviceId = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
      const staffId = 'bbbbbbbb-bbbb-4444-8888-bbbbbbbbbbbb';
      const person = { id: 'nk', email: 'nk@example.test', locale };
      let contact: { name: string; phone: string | null; email: string } = {
        name: 'Anna',
        phone: null,
        email: person.email,
      };
      const service = {
        id: serviceId,
        name: 'Cut',
        durationMinutes: 30,
        priceGrosze: 5000,
        priceFromGrosze: 5000,
        priceToGrosze: 5000,
      };
      const staff = {
        id: staffId,
        displayName: 'Ola',
        serviceIds: [serviceId],
        prices: [],
        languages: [],
        specialties: [],
      };
      const salon = {
        slug: 'nk',
        name: 'Studio',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        services: [service],
        staff: [staff],
        wishQuestions: { mood: false, note: false, drinks: [] },
      };
      let slot: { date: string; time: string; start: string; staffIds: string[] };
      let visits = 0;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const json = (route: Route, value: unknown) => route.fulfill({ json: value });
      await page.route('**/v1/**', (r) => json(r, { items: [], salons: [], total: 0, spent: [] }));
      await page.route('**/locations/nk', (r) => json(r, salon));
      await page.route('**/client/me', (r) => json(r, person));
      await page.route('**/client/me/contact', (r) => json(r, contact));
      await page.route('**/client/auth/code', (r) =>
        json(r, { codeExpiresAt: new Date(Date.now() + 600000).toISOString() }),
      );
      await page.route('**/client/auth/verify', (r) => json(r, { person, token: 'nk-session' }));
      await page.route('**/locations/nk/availability?*', (r) => {
        const query = new URL(r.request().url()).searchParams;
        expect(query.get('staffId')).toBe(staffId);
        expect(query.get('serviceId')).toBe(serviceId);
        const date = query.get('from')!;
        slot = { date, time: '11:00', start: date + 'T10:00:00Z', staffIds: [staffId] };
        return json(r, { slots: [slot] });
      });
      await page.route('**/locations/nk/holds', (r) =>
        json(r, {
          ...slot,
          holdId: 'hold-' + visits,
          holdToken: 'token',
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          staffName: 'Ola',
          serviceName: 'Cut',
          currency: 'PLN',
          priceGrosze: 5000,
          listPriceGrosze: null,
        }),
      );
      await page.route('**/client/holds/*/confirm', (r) => {
        const data = r.request().postDataJSON();
        expect(r.request().headers().authorization).toBe('Bearer nk-session');
        expect(data).toMatchObject({ name: 'Anna', phone: '+48600100200', acceptTerms: true });
        if (visits < 2 && !data.payNoticeAccepted)
          return r.fulfill({
            status: 409,
            json: { error: { code: 'BOOKING_PAY_FIRST', message: 'Payment required' } },
          });
        contact = { ...contact, name: data.name, phone: data.phone };
        visits++;
        return json(r, {
          appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
          manageToken: 'visit',
        });
      });
      const url = app.url + '/pl/b/nk?service=' + serviceId + '&staff=' + staffId;
      async function signIn() {
        await page.getByRole('textbox', { name: t.signIn.email, exact: true }).fill(person.email);
        await button(t.signIn.sendCode).click();
        await page.getByLabel(t.signIn.code, { exact: true }).fill('123456');
        await button(t.signIn.confirm).click();
      }
      await page.addInitScript(() => {
        if (sessionStorage.getItem('nk')) return;
        sessionStorage.setItem('nk', 'signed in once');
        localStorage.setItem('beauty.client.session', 'nk-session');
      });
      await page.goto(url);
      for (let visit = 0; visit < 3; visit++) {
        if (visit) await page.goto(url);
        await page.addStyleTag({ content: '[dir="auto"] {font-size: 22px !important;}' });
        await button('11:00').click();
        const phone = page.getByRole('textbox', { name: t.book.phone, exact: true });
        const contactRow = page.getByTestId('summary-contact');
        if (!visit) {
          await phone.fill('600100200');
          await button(t.book.next).click();
        } else {
          // One row with the client: a tap on it opens the details.
          await expect(contactRow).toContainText('Anna');
          await expect(contactRow).toContainText('+48600100200');
          await expect(contactRow).toHaveAccessibleName(
            [t.book.editContact, 'Anna', '+48600100200', person.email].join(', '),
          );
          await expect(phone).toHaveCount(0);
        }
        const terms = page.getByRole('checkbox', { name: t.book.acceptTerms });
        await expect(terms).toHaveCount(0);
        await expect(page.getByRole('link', { name: t.book.rulesInline })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          320,
        );
        if (visit === 1) {
          await contactRow.click();
          await expect(phone).toHaveValue('+48600100200');
          await page.route(
            '**/client/holds/hold-1/confirm',
            (r) => r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
            { times: 1 },
          );
          await button(t.book.next).click();
          await button(t.book.reserve).click();
          await signIn();
          await expect(page.getByText('Cut · Ola ·', { exact: false })).toBeVisible();
        }
        await button(t.book.reserve).click();
        if (visit < 2) {
          if (!visit) {
            await button(t.book.acceptPayNotice).click();
            await expect(page.getByText(t.book.termsNeeded, { exact: false })).toBeVisible();
            await terms.click();
          } else await expect(terms).toHaveCount(0);
          await button(t.book.acceptPayNotice).click();
        }
        await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
      }
      expect(visits).toBe(3);
    });
  });
}
