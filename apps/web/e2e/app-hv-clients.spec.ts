import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const clientsTab = (page: Page) => page.getByRole('tab', { name: t.clients.open, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL', isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('search finds the same client by name and phone; confirmed erasure survives a failed refresh', async ({
  page,
  request,
}) => {
  const account = { email: `hv-${randomUUID()}@example.org`, password: randomUUID() };
  const address = freshAddress();
  const post = async (path: string, data: object, headers = address) => {
    const response = await request.post(path, { data, headers });
    await expect(response).toBeOK();
    return response;
  };
  await post('/v1/auth/register', { ...account, name: 'HV Owner' });
  const mail = await waitForEmail(account.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const session = await (await post('/v1/auth/login', { ...account, clientType: 'mobile' })).json();
  const headers = { ...address, Authorization: 'Bearer ' + session.accessToken };
  const org = await (await post('/v1/organizations', { name: 'Studio HV' }, headers)).json();
  const base = `/v1/organizations/${org.id}`;
  await post(
    base + '/locations',
    { name: 'Studio HV', city: 'Warszawa', addressLine: 'Testowa 1', postalCode: '00-001' },
    headers,
  );
  await page.addInitScript(
    (refresh) => localStorage.setItem('beauty.business.refreshToken', refresh),
    session.refreshToken,
  );
  await page.goto(app.url);
  await clientsTab(page).click();
  await expect(page.getByText(t.clients.none, { exact: true })).toBeVisible();
  await scaleAuditText(page, page.getByRole('heading', { name: t.clients.title }));
  await button(page, t.clients.filters + ' (0)').click();
  await expect(page.getByRole('radiogroup', { name: t.clients.inactive })).toBeVisible();

  await button(page, t.clients.showResults + ' (0)').click();
  const name = 'Łucja Żółć';
  const client = await (
    await post(base + '/customers', { name, phone: '+48600123456' }, headers)
  ).json();
  const row = button(page, t.clients.card + ': ' + name);
  for (const [typed, sent] of [
    [' łUCJA ŻÓŁĆ '.normalize('NFD'), 'łUCJA ŻÓŁĆ'],
    ['600 123 456', '600123456'],
    ['+48 (600) 123‑456', '+48600123456'],
  ] as const) {
    const [response] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === base + '/customers' && url.searchParams.get('search') === sent;
      }),
      field(page, t.clients.search).fill(typed),
    ]);
    expect(response.status()).toBe(200);
    expect((await response.json()).map((item: { id: string }) => item.id)).toEqual([client.id]);
    await expect(row).toBeVisible();
  }
  await expectAuditTextFits(row);
  await row.click();
  await button(page, t.navigation.more).click();
  const erase = button(page, t.clientPrivacy.erase);
  const confirm = button(page, t.clientPrivacy.yes);
  const path = base + '/customers/' + client.id;
  const writes: unknown[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === path + '/anonymize') writes.push(req.postDataJSON());
  });
  await erase.click();
  await expectAuditTextFits(page.getByText(t.clientPrivacy.confirm, { exact: true }));
  await button(page, t.clientPrivacy.no).click();
  await expect(confirm).toBeHidden();
  expect(writes).toEqual([]);

  await erase.click();
  await page.route('**' + path, (route) => route.abort('internetdisconnected'), { times: 1 });
  await confirm.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await expect(
    page.getByText(fill(t.clientPrivacy.erased, { n: '0' }), { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name })).toHaveCount(0);
  await expect(button(page, t.visit.call + ' +48600123456')).toHaveCount(0);
  await expect(erase).toHaveCount(0);
  await button(page, t.offline.retry).click();
  await expect(page.getByRole('heading', { name: '—', exact: true })).toBeVisible();
  await expect(button(page, t.clientCard.edit)).toHaveCount(0);
  expect(writes).toEqual([{ version: client.version }]);
  await button(page, t.clients.back).click();
  await expect(page.getByText(t.clients.none, { exact: true })).toBeVisible();
});

const customers = '**/v1/organizations/org/customers';
const incomplete = {
  id: 'hv',
  name: 'Łucja Żółć',
  phone: null,
  email: null,
  locale: 'pl',
  version: 3,
  tags: [],
  note: null,
  marketingConsent: null,
  summary: {},
  visits: [],
  products: { purchases: [], totals: [] },
};

for (const edit of [false, true]) {
  test(
    (edit ? 'edit a card without contacts' : 'add a client') +
      ': field errors and a single retry after disconnect',
    async ({ page }) => {
      await installAuditSession(page, 'owner');
      await page.route(customers + '?*', (route) => route.fulfill({ json: [incomplete] }));
      await page.route(customers + '/hv', (route) => route.fulfill({ json: incomplete }));
      await page.goto(app.url);
      await clientsTab(page).click();
      const row = button(page, t.clients.card + ': ' + incomplete.name);
      await scaleAuditText(page, row.getByText(incomplete.name));
      if (edit) {
        await row.click();
        await expect(page.getByRole('heading', { name: incomplete.name })).toBeVisible();
        await expect(button(page, t.visit.sms)).toHaveCount(0);
        await expect(page.getByRole('button', { name: new RegExp(t.visit.call) })).toHaveCount(0);
      }
      const k = t.clientCard;
      await button(page, edit ? k.edit : k.add).click();
      const name = field(page, k.name);
      const phone = field(page, k.phone);
      const email = field(page, k.email);
      const save = button(page, edit ? k.saveEdit : k.create);
      await expect(phone).toHaveValue('');
      await expect(email).toHaveValue('');
      await name.fill('Ola Żak');
      await save.click();
      await expect(phone).toHaveAccessibleDescription('! ' + k.badPhone);
      await phone.fill('600 123 456');
      await email.fill('o..la@example.org');
      const writes: unknown[] = [];
      await page.route(edit ? customers + '/hv' : customers, async (route) => {
        expect(route.request().method()).toBe(edit ? 'PATCH' : 'POST');
        writes.push(route.request().postDataJSON());
        if (writes.length === 1)
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Invalid input',
                details: [{ path: 'email', message: 'invalid' }],
              },
            },
          });
        if (writes.length === 2) return route.abort('internetdisconnected');
        return route.fulfill({
          json: { ...incomplete, name: 'Ola Żak', phone: '+48600123456', email: 'ola@example.org' },
        });
      });
      await save.click();
      await expect(email).toHaveAccessibleDescription('! ' + k.badEmail);
      await expect(email).toHaveAttribute('aria-invalid', 'true');
      await email.fill('ola@example.org');
      await save.evaluate((element) => {
        (element as HTMLElement).click();
        (element as HTMLElement).click();
      });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        t.offline.title,
      );
      await expect(name).toHaveValue('Ola Żak');
      await expect(phone).toHaveValue('600 123 456');
      await expect(email).toHaveValue('ola@example.org');
      expect(writes).toHaveLength(2);
      await expectAuditTextFits(save);
      await save.click();
      await expect(page.getByText(edit ? k.saved : k.created, { exact: true })).toBeVisible();
      const expected = {
        name: 'Ola Żak',
        phone: '+48600123456',
        email: 'ola@example.org',
        ...(edit ? { version: 3 } : { locale: 'pl' }),
      };
      expect(writes.slice(1)).toEqual([expected, expected]);
    },
  );
}

test('the current booking status and its expanded details are readable at 320 px', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase, (route) =>
    route.fulfill({ json: { onlineBookingEnabled: true, slug: 'studio-hv' } }),
  );
  await page.route('**/v1/public/locations/studio-hv', (route) =>
    route.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        openingHours: [],
        todayHours: { date: '2026-12-03', intervals: [{ start: '09:00', end: '17:00' }] },
      },
    }),
  );
  await page.clock.setFixedTime(new Date('2026-12-03T11:00:00Z'));
  await page.goto(app.url);
  await page.getByTestId('calendar-summary-action').click();
  const card = page.getByRole('group', { name: t.clientsNow.label, exact: true });
  const heading = card.getByRole('heading', { name: t.clientsNow.label });
  await scaleAuditText(page, heading);
  await expect(heading).toHaveAccessibleDescription(
    fill(t.clientsNow.openUntil, { time: '17:00' }),
  );
  const more = card.getByRole('button', { name: t.navigation.more + ': ' + t.clientsNow.label });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const hours = card.getByText(fill(t.clientsNow.today, { hours: '09:00–17:00' }));
  await expectAuditTextFits(hours);
  await expectAuditTextFits(card.getByText(t.clientsNow.hint));
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(hours).toBeHidden();
});
