import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { installAuditSession, useAuditPreview, expectAuditTextFits } from './audit-business';

const url = useAuditPreview();
const customers = '**/v1/organizations/org/customers';
const detail = customers + '/dc';
const protection = '**/cancellation-guard/clients/dc';
const client = {
  id: 'dc',
  name: 'Anna Żak',
  phone: '+48600100201',
  email: null,
  locale: 'pl',
  version: 1,
  tags: [],
  note: null,
  birthday: null,
  marketingConsent: null,
  summary: {},
  visits: [],
  products: { purchases: [], totals: [] },
};
async function twice(control: Locator) {
  await expect(control).toBeEnabled();
  await control.scrollIntoViewIfNeeded();
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await control.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}
for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  for (const role of ['owner', 'manager'] as const) {
    const width = role === 'owner' ? 320 : 390;
    test.describe(locale + ' ' + role + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 740 } });
      test('lost replies at 130% text', async ({ page }) => {
        const t = DICTIONARIES[locale],
          k = t.clientCard,
          c = t.clients;
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByRole('textbox', { name, exact: true });
        const message = (text: string) => page.getByText(text, { exact: true });
        await installAuditSession(page, role);
        const rows = Array.from({ length: 10 }, (_, i) => ({
          ...client,
          id: 'row' + i,
          name: 'DC ' + i,
          phone: '+4860010030' + i,
        }));
        const background: string[] = [];
        await page.route(customers + '/row*', (route) => {
          background.push(route.request().url());
          return route.fulfill({ json: client });
        });
        let creates = 0;
        await page.route(customers + '?*', (route) => {
          const search = new URL(route.request().url()).searchParams.get('search');
          return route.fulfill({ json: search === client.phone ? [{ ...client, locale }] : rows });
        });
        await page.route(customers, (route) => {
          creates++;
          return route.abort('internetdisconnected');
        });
        let card = { ...client, locale };
        const patches: Record<string, unknown>[] = [];
        let attempts = 0;
        await page.route(detail, (route) => {
          if (route.request().method() === 'GET') return route.fulfill({ json: card });
          const patch = route.request().postDataJSON();
          patches.push(patch);
          attempts++;
          if (attempts === 1) {
            card = {
              ...card,
              ...(role === 'owner' ? patch : { name: 'email' in patch ? 'Anna Nowak' : card.name }),
              version: card.version + 1,
            };
            return route.abort('internetdisconnected');
          }
          if (patch.version !== card.version)
            return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          card = { ...card, ...patch, version: card.version + 1 };
          return route.fulfill({ json: card });
        });
        const guard = {
          rule: 'salon',
          flagged: true,
          enabled: true,
          reasons: [],
          history: [],
          currency: 'PLN',
        };
        await page.route(protection, (r) => r.fulfill({ json: guard }));
        let rules = 0,
          releases = 0,
          erasures = 0;
        await page.route(protection + '/rule', (r) => {
          if (++rules === 2) guard.rule = 'trusted';
          return r.abort('internetdisconnected');
        });
        await page.route(protection + '/release', (r) => {
          releases++;
          guard.flagged = false;
          return r.abort('internetdisconnected');
        });
        await page.route(detail + '/anonymize', (r) => {
          if (++erasures === 2)
            Object.assign(card, {
              anonymizedAt: '2026-10-10T12:00:00Z',
              name: '—',
              phone: null,
              email: null,
              note: null,
              tags: [],
              birthday: null,
            });
          return r.abort('internetdisconnected');
        });
        await page.clock.install();
        await page.goto(url());
        await page.getByRole('tab', { name: c.open, exact: true }).click();
        const heading = page.getByRole('heading', { name: c.title, exact: true });
        const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const normal = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(normal * 1.3, 1);
        if (role === 'owner') {
          let exports = 0;
          await page.route(customers + '/export.csv?*', (route) =>
            ++exports === 1
              ? route.abort('internetdisconnected')
              : route.fulfill({ contentType: 'text/csv', body: 'name' }),
          );
          await button(c.filters + ' (0)').click();
          await button(c.csv).click();
          await expect(message(t.error.network)).toBeVisible();
          await Promise.all([
            page.waitForEvent('download'),
            button(t.offline.retry).last().click(),
          ]);
          await expect(message(t.error.network)).toHaveCount(0);
          await button(k.cancel).click();
        }
        await button(k.add).click();
        await field(k.name).fill(client.name);
        await field(k.phone).fill(client.phone);
        await twice(button(k.create));
        const banner = page.getByTestId('offline-banner').getByRole('alert');
        await expect(banner).toHaveText(t.offline.title);
        // Expose another batch of rows after the write failed, past FlatList's minimumViewTime.
        const last = button(c.card + ': DC 9');
        await expect(async () => {
          await last.scrollIntoViewIfNeeded();
          await expect(last).toBeInViewport({ timeout: 500 });
        }).toPass({ timeout: 5000 });
        await page.clock.runFor(600);
        expect(background.some((path) => path.endsWith('/row9'))).toBe(false);
        await expect(banner).toHaveText(t.offline.title);
        await expect(message(t.error.network)).toBeVisible();
        await twice(button(k.create));
        await expect(message(k.created)).toBeVisible();
        expect(creates).toBe(1);
        async function retryEdit(save: Locator, label: string, value: string, saved: string) {
          attempts = 0;
          const version = card.version;
          await twice(save);
          await expect(message(t.error.network)).toBeVisible();
          await expect(field(label)).toHaveValue(value);
          await twice(save);
          if (role === 'manager') {
            await expect(message(c.conflict)).toBeVisible();
            await expect(field(label)).toHaveValue(value);
            await twice(save);
          }
          await expect(message(saved)).toBeVisible();
          expect(attempts).toBe(role === 'owner' ? 2 : 3);
          expect(patches.slice(-attempts).map((p) => p.version)).toEqual(
            role === 'owner' ? [version, version] : [version, version, version + 1],
          );
        }
        await button(c.edit).click();
        await field(c.note).fill('DC note');
        await field(c.tags).fill('VIP, DC');
        await retryEdit(button(c.save), c.note, 'DC note', c.saved);
        await expect(message('VIP')).toBeVisible();
        await button('🎂 ' + c.birthdayAdd).click();
        await field(c.birthdayDay).fill('15');
        await field(c.birthdayMonth).fill('3');
        await retryEdit(button(c.save), c.birthdayDay, '15', c.birthdaySaved);
        await button(k.edit).click();
        await field(k.email).fill('dc@example.org');
        await retryEdit(button(k.saveEdit), k.email, 'dc@example.org', k.saved);
        if (role === 'manager') expect(card.name).toBe('Anna Nowak');
        await button(t.navigation.more).click();
        await button(c.guard.rulesTitle).click();
        const trusted = page.getByRole('radio', { name: c.guard.rules.trusted, exact: true });
        await twice(trusted);
        await expect(message(t.error.network)).toBeVisible();
        await twice(trusted);
        await expect(message(c.guard.ruleSaved)).toBeVisible();
        expect(rules).toBe(2);
        await button(c.guard.release).click();
        await field(fill(c.guard.note, { currency: 'zł' })).fill('DC');
        await twice(button(c.guard.releaseYes));
        await expect(message(c.guard.released)).toBeVisible();
        expect(releases).toBe(1);
        const p = t.clientPrivacy;
        if (role === 'owner') {
          await page.route(detail + '/export', (route) =>
            route.fulfill({ json: { client: card } }),
          );
          await page.route(detail + '/export', (route) => route.abort('internetdisconnected'), {
            times: 1,
          });
          await button(p.download).click();
          await expect(message(t.error.network)).toBeVisible();
          await Promise.all([page.waitForEvent('download'), button(t.offline.retry).click()]);
          await expect(message(t.error.network)).toHaveCount(0);
          await button(p.erase).click();
          await twice(button(p.yes));
          await expect(message(t.error.network)).toBeVisible();
          await expect(button(p.yes)).toHaveCount(0);
          expect(erasures).toBe(1);
          await button(p.erase).click();
          await twice(button(p.yes));
          await expect(
            page.getByText(p.anonymized.split('{date}')[0]!, { exact: false }),
          ).toBeVisible();
          expect(erasures).toBe(2);
        } else await expect(button(p.erase)).toHaveCount(0);
      });
    });
  }
}
