import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { enterGuestCode, sendGuestCode } from './guest-booking';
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
          const confirm = guest ? '**/v1/public/holds/*/confirm' : '**/client/holds/*/confirm';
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
          const codes: object[] = [];
          await page.route('**/v1/public/holds/*/code', (r) => {
            codes.push(r.request().postDataJSON());
            return r.fulfill({ json: { codeExpiresAt: slot.start } });
          });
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
          await enlargeText(
            page.getByRole('heading', { name: b.chooseMaster, exact: true }),
            width,
          );
          await button(/^Ola,/).click();
          await button(slot.time).click();
          const footer = page.getByTestId('booking-step-footer');
          const next = footer.getByRole('button', { name: guest ? b.sendCode : b.next });
          // The client's row of the summary; its name reads out the e-mail as well.
          const edit = button(new RegExp('^' + b.editContact + ', '));
          const reserve = button(b.reserve);
          const phone = field(b.phone);
          await expect(page.getByText(b.whoIsComing, { exact: true })).toHaveCount(0);
          if (!guest) {
            await target(edit);
            await expect(page.getByText('Anna', { exact: true })).toBeVisible();
            await edit.click();
          }
          await field(b.name).fill('Maria Kowalska');
          await phone.fill('601202303');
          if (guest) await field(b.email).fill(person.email);
          await target(phone);
          await target(field(b.name));
          await target(next);
          await page.setViewportSize({ width, height: 390 });
          await phone.focus();
          await phone.scrollIntoViewIfNeeded();
          await expect(phone).toBeInViewport({ ratio: 1 });
          await expect(next).toBeInViewport({ ratio: 1 });
          expect(
            (await phone.boundingBox())!.y + (await phone.boundingBox())!.height,
          ).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
          await page.setViewportSize({ width, height: 750 });
          /** The last step: a guest's code books the visit, a signed-in client taps the button. */
          const book = async () => {
            if (!guest) return reserve.click();
            await sendGuestCode(page, locale);
            await enterGuestCode(page, '123456', locale);
          };
          if (!guest) {
            await next.click();
            for (const text of ['Maria Kowalska', '601202303'])
              await expect(page.getByText(text, { exact: true })).toBeVisible();
            await expect(edit).toHaveAccessibleName(
              [b.editContact, 'Maria Kowalska', '601202303', person.email].join(', '),
            );
            await target(reserve);
          }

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
            await book();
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
          if (!guest) {
            await next.click();
            await expect(edit).toHaveAccessibleName(new RegExp(person.email));
          }
          const code = guest ? 'SLOT_TAKEN' : 'HOLD_EXPIRED';
          await page.route(confirm, (r) => r.fulfill({ status: 409, json: { error: { code } } }), {
            times: 1,
          });
          await book();
          await expect(page.getByRole('alert')).toHaveText(
            guest ? t.visit.slotTaken : b.HOLD_EXPIRED,
          );
          await button(slot.time).click();
          // Nothing has to be typed again.
          if (guest) {
            await expect(field(b.name)).toHaveValue('Maria Kowalska');
            await expect(phone).toHaveValue('602303404');
            await expect(field(b.email)).toHaveValue(person.email);
          } else
            for (const text of ['Maria Kowalska', '601202303'])
              await expect(page.getByText(text, { exact: true })).toBeVisible();
          const accept = button(b.acceptPayNotice);
          if (width === 320) {
            await page.route(
              confirm,
              (r) => r.fulfill({ status: 409, json: { error: { code: 'BOOKING_PAY_FIRST' } } }),
              { times: 1 },
            );
            await book();
            await target(accept);
          } else if (!guest) await rejectField('acceptTerms');
          const submit = width === 320 ? accept : reserve;
          // A guest agrees by asking for the code; the salon may ask a signed-in client again.
          if (!guest) {
            await target(submit);
            const terms = page.getByRole('checkbox', { name: b.acceptTerms, exact: true });
            await target(terms);
            if (width === 390)
              await expect(terms).toHaveAccessibleDescription('! ' + b.termsNeeded);
            await submit.click();
            await expect(terms).toHaveAccessibleDescription('! ' + b.termsNeeded);
            await expect(terms).toHaveAttribute('aria-invalid', 'true');
            await terms.click();
            await expect(terms).toBeChecked();
          }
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
          if (guest && width === 390) await book();
          else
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
          const contact = {
            name: 'Maria Kowalska',
            phone: guest ? '+48602303404' : '+48601202303',
            acceptTerms: true,
          };
          expect(attempts[0]!.body).toMatchObject({
            ...(guest ? { code: '123456' } : contact),
            ...(width === 320 ? { payNoticeAccepted: true } : {}),
          });
          if (guest) expect(codes.at(-1)).toMatchObject({ ...contact, email: person.email });
        });
      });
    }
  }
}
