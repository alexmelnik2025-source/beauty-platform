import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 750 } });

test('signed in again on the questions without a connection, the client can go on', async ({
  page,
}) => {
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  const person = { id: 'booking-client', email: 'anna@example.com', locale: 'pl' };
  let contactLost = false;
  let signedOut = false;

  const { path } = await mockBookingSteps(page);
  await page.route('**/v1/client/me/contact', (r) =>
    contactLost
      ? r.abort('connectionreset')
      : r.fulfill({ json: { email: person.email, name: null, phone: null } }),
  );
  await page.route('**/v1/client/me', (r) =>
    signedOut
      ? r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } })
      : r.fulfill({ json: person }),
  );
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: '2027-01-12T07:10:00Z' } }),
  );
  await page.route('**/v1/client/auth/verify', (r) => r.fulfill({ json: { person, token: 'n' } }));

  await page.goto(app.url + path);
  await button(/^Ola,/).click();
  await button('11:00').click();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field(pl.book.name).fill('Anna Nowak');
  await field(pl.book.phone).fill('600100200');
  await button(pl.book.next).click();
  await page.getByTestId('summary-wishes').click();
  await expect(page.getByText(pl.wishStep.moodQ)).toBeVisible();

  // The session ended while the phone lay aside.
  signedOut = true;
  contactLost = true;
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await page.getByRole('textbox', { name: pl.signIn.email, exact: true }).fill(person.email);
  await button(pl.signIn.sendCode).click();
  await page.getByLabel(pl.signIn.code, { exact: true }).fill('123456');
  await button(pl.signIn.confirm).click();

  await expect(page.getByText(pl.wishStep.moodQ)).toBeVisible();
  await expect(page.getByText(pl.error.network)).toBeVisible();
  contactLost = false;
  await button(pl.retry).click();
  await button(pl.book.next).click();
  await expect(button(pl.book.reserve)).toBeEnabled();
  await expect(page.getByText(/Anna Nowak/)).toBeVisible();
});
