import { openVisitsSignIn } from './client-tabs';
import { expect, test, type Locator, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ locale: 'pl-PL', viewport: { width: 320, height: 568 }, isMobile: true });
const t = DICTIONARIES.pl;
const account = 'iu@example.com';
let app: Awaited<ReturnType<typeof serveApp>>;

test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/public/locations?*', (route) =>
    route.fulfill({ json: { items: [], openNowCount: 0 } }),
  );
});

async function expectTarget(control: Locator) {
  await expectFits(control);
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

test('pastes all six digits and requires a changed code after a rejected attempt', async ({
  page,
  context,
}) => {
  const sends: unknown[] = [];
  const verified: string[] = [];
  await page.route('**/v1/client/auth/code', (route) => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600_000).toISOString() } });
  });
  await page.route('**/v1/client/auth/verify', (route) => {
    const { code } = route.request().postDataJSON();
    verified.push(code);
    if (code === '012346') {
      return route.fulfill({
        json: { person: { id: 'iu', email: account, locale: 'pl' }, token: 'iu-session' },
      });
    }
    return route.fulfill({ status: 400, json: { error: { code: 'INVALID_CODE' } } });
  });
  await page.route('**/v1/client/{appointments?*,waitlist}', (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app.url });
  await page.goto(app.url);
  await openVisitsSignIn(page);
  const email = page.getByRole('textbox', { name: t.signIn.email, exact: true });
  const send = page.getByRole('button', { name: t.signIn.sendCode, exact: true });
  await enlargeText(email);
  await expectTarget(email);
  await expectTarget(send);
  await expect(send).toBeDisabled();
  for (const invalid of ['+48 600 100 200', '+44 7700 900123', 'a'.repeat(250) + '@ex.pl']) {
    await email.fill(invalid);
    await email.press('Enter');
    await expect(email).toHaveAccessibleDescription('! ' + t.signIn.badEmail);
    await expect(email).toBeFocused();
    expect(sends).toEqual([]);
  }

  await email.fill(account.toUpperCase());
  await send.click();
  const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
  const confirm = page.getByRole('button', { name: t.signIn.confirm, exact: true });
  await expect(code).toBeFocused();
  expect(sends).toEqual([{ email: account, locale: 'pl' }]);
  await expectTarget(code);
  await expectTarget(confirm);
  await expect(confirm).toBeDisabled();
  await page.evaluate(() => navigator.clipboard.writeText(' 012‑345 '));
  await code.press('Control+v');
  await expect(code).toHaveValue('012345');
  await confirm.click();
  await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
  await expect(page.getByRole('alert')).toHaveText('! ' + t.signIn.badCode);
  await expect(confirm).toBeDisabled();
  await code.press('Enter');
  await code.fill('012346');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: t.visits.upcoming, selected: true })).toBeVisible();
  await expect(
    page.getByText(fill(t.visits.signedInAs, { email: account }), { exact: true }),
  ).toHaveCount(0);
  expect(verified).toEqual(['012345', '012346']);
});

test('double tapping resend makes one request and retrying restores the timer', async ({
  page,
}) => {
  const start = new Date('2026-12-03T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const sends: unknown[] = [];
  let pending: Route | undefined;
  await page.route('**/v1/client/auth/code', (route) => {
    sends.push(route.request().postDataJSON());
    if (sends.length === 2) {
      pending = route;
      return;
    }
    const lifetime = sends.length === 1 ? 6000 : 66000;
    return route.fulfill({ json: { codeExpiresAt: new Date(+start + lifetime).toISOString() } });
  });
  await page.route('**/v1/client/auth/verify', (route) =>
    route.fulfill({ status: 410, json: { error: { code: 'CODE_EXPIRED' } } }),
  );
  await page.goto(app.url);
  await openVisitsSignIn(page);
  const email = page.getByRole('textbox', { name: t.signIn.email, exact: true });
  await enlargeText(email);
  await email.fill(account);
  await email.press('Enter');
  const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
  const timer = page.getByRole('timer');
  const resend = page.getByRole('button', { name: t.signIn.resend, exact: true });
  await expect(timer).toHaveText('0:05');
  await page.clock.fastForward(5000);
  await expect(timer).toHaveText('0:00');
  await code.fill('000001');
  await code.press('Enter');
  await expect(code).toHaveAccessibleDescription('! ' + t.signIn.newCodeNeeded);
  await expect(timer).toHaveCount(0);
  await expectTarget(resend);
  await resend.dblclick({ force: true });
  await expect(resend).toBeDisabled();
  await expect.poll(() => Boolean(pending)).toBe(true);
  await pending!.abort('connectionreset');
  await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
  await expect(code).toHaveValue('000001');
  const retry = page.getByRole('button', { name: t.retry, exact: true });
  await expectTarget(retry);
  await retry.click();
  await expect(timer).toHaveText('1:00');
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(sends).toEqual(Array(3).fill({ email: account, locale: 'pl' }));
});
