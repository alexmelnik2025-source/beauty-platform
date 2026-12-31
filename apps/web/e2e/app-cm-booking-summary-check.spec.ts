import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect(
    await control.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
    ),
  ).toBe(true);
}

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const width of [320, 390]) {
    for (const guest of [true, false]) {
      test.describe(`${locale} ${width} ${guest ? 'guest' : 'signed in'}`, () => {
        test.use({ locale, viewport: { width, height: 750 } });
        test('contact edits, validation, lost slot and safe confirmation retry', async ({
          page,
        }) => {
          const { slot, path, service, staff } = await mockBookingSteps(page, '11:00', {
            mood: false,
            note: false,
            drinks: [],
          });
          const t = DICTIONARIES[locale];
          const b = t.book;
          const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
          const field = (name: string) => page.getByRole('textbox', { name, exact: true });
          const person = { id: 'cm', locale, email: 'maria@example.com' };
          await page.route('**/client/me', (r) => r.fulfill({ json: person }));
          await page.route('**/client/me/contact', (r) =>
            r.fulfill({ json: { ...person, name: 'Anna', phone: '+48600100200' } }),
          );
          if (guest) {
            // The shared fixture starts with a saved session. Make it expire before booking.
            await page.route(
              '**/client/me',
              (r) => r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
              { times: 1 },
            );
          }
          await page.route('**/client/auth/code', (r) =>
            r.fulfill({ json: { codeExpiresAt: slot.start } }),
          );
          await page.route('**/client/auth/verify', (r) =>
            r.fulfill({ json: { person, token: 'cm-session' } }),
          );
          await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
          async function signIn() {
            await field(t.signIn.email).fill('old@example.com');
            await field(t.signIn.email).fill(person.email);
            await button(t.signIn.sendCode).click();
            await field(t.signIn.code).fill('123456');
            await button(t.signIn.confirm).click();
          }
          if (guest) await signIn();
          await enlargeText(
            page.getByRole('heading', { name: b.chooseMaster, exact: true }),
            width,
          );
          await button(/^Ola,/).click();
          await button(slot.time).click();
          const next = page
            .getByTestId('booking-step-footer')
            .getByRole('button', { name: b.next });
          const edit = button(b.editContact);
          await target(edit);
          await expect(edit).toHaveText('');
          const reserve = button(b.reserve);
          await expect(page.getByText(b.whoIsComing, { exact: true })).toHaveCount(0);
          await expect(edit).toHaveText('');
          await expect(page.getByText('Anna', { exact: true })).toBeVisible();
          await target(edit);
          await edit.click();
          const phone = field(b.phone);
          await field(b.name).fill('Maria Kowalska');
          await phone.fill('601202303');
          await target(phone);
          await target(field(b.name));
          await target(next);
          await page.setViewportSize({ width, height: 390 });
          await expect(phone).toBeInViewport({ ratio: 1 });
          await expect(next).toBeInViewport({ ratio: 1 });
          expect(
            (await phone.boundingBox())!.y + (await phone.boundingBox())!.height,
          ).toBeLessThanOrEqual(
            (await page.getByTestId('booking-step-footer').boundingBox())!.y + 1,
          );
          await page.setViewportSize({ width, height: 750 });
          await next.click();
          for (const text of ['MK', 'Maria Kowalska', '601202303', person.email])
            await expect(page.getByText(text, { exact: true })).toBeVisible();
          await target(reserve);
          const confirm = '**/client/holds/*/confirm';
          async function rejectField(path: string) {
            await page.route(
              confirm,
              (r) =>
                r.fulfill({
                  status: 400,
                  json: { error: { code: 'VALIDATION_ERROR', details: [{ path }] } },
                }),
              { times: 1 },
            );
            await reserve.click();
          }
          await rejectField(guest ? 'phone' : 'email');
          const invalid = field(guest ? b.phone : b.email);
          await expect(invalid).toHaveAttribute('aria-invalid', 'true');
          await expect(invalid).toHaveAccessibleDescription(
            '! ' + (guest ? b.badPhone : b.badEmail),
          );
          if (guest) await phone.fill('602303404');
          else {
            await expect(invalid).toHaveValue(person.email);
            await button(t.visits.signOut).click();
            person.email = 'corrected@example.com';
            person.id = 'corrected';
            await signIn();
            await button(slot.time).click();
            await edit.click();
            await field(b.name).fill('Maria Kowalska');
            await phone.fill('601202303');
          }
          await next.click();
          await expect(page.getByText(person.email, { exact: true })).toBeVisible();
          const code = guest ? 'SLOT_TAKEN' : 'HOLD_EXPIRED';
          await page.route(confirm, (r) => r.fulfill({ status: 409, json: { error: { code } } }), {
            times: 1,
          });
          await reserve.click();
          await expect(page.getByRole('alert')).toHaveText(
            guest ? t.visit.slotTaken : b.HOLD_EXPIRED,
          );
          await button(slot.time).click();
          await expect(page.getByText('Maria Kowalska', { exact: true })).toBeVisible();
          await expect(
            page.getByText(guest ? '602303404' : '601202303', { exact: true }),
          ).toBeVisible();
          if (width === 320) {
            await page.route(
              confirm,
              (r) => r.fulfill({ status: 409, json: { error: { code: 'BOOKING_PAY_FIRST' } } }),
              { times: 1 },
            );
            await reserve.click();
          } else await rejectField('acceptTerms');
          const submit = width === 320 ? button(b.acceptPayNotice) : reserve;
          await target(submit);
          const terms = page.getByRole('checkbox', { name: b.acceptTerms, exact: true });
          await target(terms);
          if (width === 390) await expect(terms).toHaveAccessibleDescription('! ' + b.termsNeeded);
          await submit.click();
          await expect(terms).toHaveAccessibleDescription('! ' + b.termsNeeded);
          await expect(terms).toHaveAttribute('aria-invalid', 'true');
          await terms.click();
          await expect(terms).toBeChecked();
          const attempts: { key: string | undefined; body: unknown }[] = [];
          await page.route(confirm, (r) => {
            attempts.push({
              key: r.request().headers()['idempotency-key'],
              body: r.request().postDataJSON(),
            });
            return attempts.length === 1
              ? r.abort()
              : r.fulfill({
                  json: {
                    appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
                    manageToken: 'cm',
                  },
                });
          });
          await submit.evaluate((el) => {
            (el as HTMLElement).click();
            (el as HTMLElement).click();
          });
          await expect(page.getByRole('alert').filter({ hasText: t.error.network })).toBeVisible();
          expect(attempts).toHaveLength(1);
          await button(t.retry).click();
          await expect(page.getByRole('heading', { name: b.doneTitle })).toBeVisible();
          expect(attempts[0]!.key).toBeTruthy();
          expect(attempts).toEqual([attempts[0], attempts[0]]);
          expect(attempts[0]!.body).toMatchObject({
            name: 'Maria Kowalska',
            phone: guest ? '+48602303404' : '+48601202303',
            acceptTerms: true,
            ...(width === 320 ? { payNoticeAccepted: true } : {}),
          });
        });
      });
    }
  }
}
