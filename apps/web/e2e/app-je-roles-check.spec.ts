import { expect, test, type APIRequestContext, type Page, type Request } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import { lookWords } from '../../mobile-business/src/locales/lookWords';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { serveApp } from './mobile-app';
import { openShopSettings, ordersHeading } from './shop-screens';

const levels = ['owner', 'manager', 'reception', 'specialist_pro', 'specialist'] as const;
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

// Inspect rendered text inside controls and headings, including wrappable menu rows.
// Scrollable containers may intentionally extend beyond their viewport (calendar grid).
async function layout(page: Page, menu: boolean) {
  return page.evaluate((menu) => {
    const issues = new Set<string>();
    if (document.documentElement.scrollWidth > innerWidth) issues.add('horizontal page overflow');
    const selector = '[role="button"],button,[role="tab"],[role="heading"],h1,h2,h3,h4,h5,h6';
    for (const control of document.querySelectorAll(selector)) {
      const box = control.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const name = control.getAttribute('aria-label') || control.textContent?.trim() || '';
      if (menu && (box.left < -1 || box.right > innerWidth + 1))
        issues.add('outside viewport: ' + name);
      const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim() || node.parentElement?.closest('[aria-hidden="true"]'))
          continue;
        // The space at a line break hangs over the edge and is not seen: measure the words.
        for (const word of node.textContent.matchAll(/\S+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          for (const line of range.getClientRects()) {
            const label = node.parentElement!.getBoundingClientRect();
            if (menu && line.width && (line.left < label.left - 1 || line.right > label.right + 1))
              issues.add('clipped label: ' + name);
            if (
              line.width &&
              (line.left < box.left - 1 ||
                line.right > box.right + 1 ||
                line.top < box.top - 2 ||
                line.bottom > box.bottom + 2)
            )
              issues.add('clipped: ' + name);
          }
        }
      }
      for (const sibling of control.parentElement?.children ?? []) {
        if (sibling === control || !sibling.matches(selector)) continue;
        const other = sibling.getBoundingClientRect();
        if (
          Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 &&
          Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1
        )
          issues.add('overlap: ' + name);
      }
    }
    return [...issues].sort();
  }, menu);
}

function observeScreen(page: Page) {
  const errors: string[] = [];
  const pending = new Set<Request>();
  page.on('request', (request) => {
    if (request.url().includes('/v1/')) pending.add(request);
  });
  page.on('requestfinished', (request) => pending.delete(request));
  page.on('requestfailed', (request) => {
    pending.delete(request);
    if (request.url().includes('/v1/') && request.failure()?.errorText !== 'net::ERR_ABORTED')
      errors.push(request.failure()?.errorText ?? 'Request failed');
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.url().includes('/v1/') && r.status() >= 400)
      errors.push(
        r.status() + ' ' + new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':id'),
      );
  });
  return async function inspect(screen: string) {
    // Let effects start reads, then wait for their responses and React's next paint.
    await expect
      .poll(
        async () => {
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          return pending.size;
        },
        { intervals: [0] },
      )
      .toBe(0);
    expect
      .soft(await layout(page, screen === 'menu' || screen === 'language'), screen + ' layout')
      .toEqual([]);
    const observed = errors.splice(0).sort();
    const alerts = await page.getByRole('alert').allTextContents();
    expect.soft(observed, screen + ' errors').toEqual([]);
    expect.soft(alerts, screen + ' alerts').toEqual([]);
  };
}

for (const level of levels) {
  test.describe(level, () => {
    let api: APIRequestContext;
    let salon: Awaited<ReturnType<typeof createRoleSalon>>;
    const manages = level === 'owner' || level === 'manager';
    const pro = level === 'specialist_pro';
    const desk = manages || level === 'reception';
    const sections = manages || pro;
    test.beforeAll(async ({ playwright }) => {
      api = await playwright.request.newContext({
        baseURL: process.env.API_URL ?? 'http://localhost:4000',
        extraHTTPHeaders: freshAddress(),
      });
      salon = await createRoleSalon(api);
      const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
      if (level === 'owner') {
        await expect(
          await api.post(salon.base + '/locations', {
            headers,
            data: {
              name: 'JE second',
              city: 'Warszawa',
              addressLine: 'Testowa 2',
              postalCode: '00-001',
            },
          }),
        ).toBeOK();
      }
      if (pro || level === 'reception') {
        const response = await api.get(salon.base + '/members', { headers });
        await expect(response).toBeOK();
        const members: { role: string; membershipId: string; version: number }[] =
          await response.json();
        const member = members.find((m) => m.role === 'staff')!;
        await expect(
          await api.put(salon.base + '/members/' + member.membershipId + '/permissions', {
            headers,
            data: {
              access: level,
              version: member.version,
              staffCategoryId: null,
              overrides: pro
                ? {
                    manageTeam: true,
                    manageServices: true,
                    manageShop: true,
                    manageSettings: true,
                    viewReports: true,
                  }
                : {},
            },
          }),
        ).toBeOK();
      }
    });
    test.afterAll(async () => {
      await api?.dispose();
    });

    for (const locale of ['pl', 'uk'] as const) {
      for (const width of [320, 390]) {
        test.describe(locale + ' ' + width, () => {
          const device = { locale, viewport: { width, height: 800 }, isMobile: true };
          test.use(device);
          test('walks every menu entry at 130% text', async ({ page, browser }) => {
            // Each walk owns a separate session, error log and viewport. Both return to
            // the menu after every destination so they can navigate independently.
            const other = await browser.newPage(device);
            try {
              await Promise.all([walk(page, 'first'), walk(other, 'second')]);
            } finally {
              await other.close();
            }
          });

          async function walk(page: Page, half: 'first' | 'second') {
            // Session refreshes use the browser IP as their rate-limit key.
            await page.setExtraHTTPHeaders(freshAddress());
            const t = DICTIONARIES[locale];
            const session = await salon.login(manages ? level : 'staff');
            await page.addInitScript(
              (token) => localStorage.setItem('beauty.business.refreshToken', token),
              session.refreshToken,
            );
            const inspect = observeScreen(page);
            const button = (name: string) => page.getByRole('button', { name, exact: true });
            const tab = (name: string) => page.getByRole('tab', { name, exact: true });
            const heading = (name: string) => page.getByRole('heading', { name, exact: true });
            await page.goto(app.url);
            const salonChoice = page.getByRole('button', { name: /^Studio EJ / });
            if (level === 'owner') await salonChoice.click();
            // Staff permissions arrive after the initial calendar. The extra tabs
            // shift More, so wait for the role's navigation before clicking it.
            if (level === 'reception')
              await expect(tab(DICTIONARIES.pl.businessMenu.orders.title)).toBeVisible();
            if (pro) await expect(tab(DICTIONARIES.pl.shop.open)).toBeVisible();
            await tab(DICTIONARIES.pl.navigation.more).click();
            await expect(heading(DICTIONARIES.pl.navigation.more)).toBeVisible();
            if (locale === 'uk') {
              await button(DICTIONARIES.pl.language + ': ' + LANGUAGE_NAMES.pl).click();
              await button('UA · ' + LANGUAGE_NAMES.uk).click();
            }
            const title = heading(t.navigation.more);
            const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
            const before = await size();
            await page.addStyleTag({
              content: '* { -webkit-text-size-adjust: 130% !important }',
            });
            expect(await size()).toBeCloseTo(before * 1.3, 1);
            expect(await page.evaluate(() => innerWidth)).toBe(width);
            const menu = async () => {
              if (!(await title.isVisible())) await tab(t.navigation.more).click();
              await expect(title).toBeVisible();
            };
            const orders = t.businessMenu.orders.title;
            const bottom = [
              [t.navigation.calendar, '', true],
              [t.clients.open, t.clients.title, desk],
              [t.shop.open, t.shop.title, sections],
              [orders, orders, level === 'reception'],
            ] as const;
            const visibleTabs = bottom.filter(([, , allowed]) => allowed);
            expect(
              await page
                .getByRole('tab')
                .evaluateAll((tabs) => tabs.map((el) => el.getAttribute('aria-label'))),
            ).toEqual([...visibleTabs.map(([name]) => name), t.navigation.more]);
            const entries = [
              [t.businessMenu.teamAndHours, t.team.title, sections],
              [t.schedule.teamOpen, t.schedule.teamTitle, false],
              [t.schedule.open, t.schedule.title, !desk],
              [t.mySpace.myClients, t.mySpace.myClients, !manages],
              [t.mySpace.myWaitlist, t.mySpace.myWaitlist, !manages],
              [t.mySpace.myLink, t.mySpace.linkTitle, !manages],
              // Whoever runs the shop has it as a tab.
              [t.shop.open, t.shop.title, !sections],
              [t.services.open, t.services.title, sections],
              [t.bookingLink.open, t.bookingLink.title, sections],
              [t.guard.open, t.guard.title, sections],
              [t.happyHours.open, t.happyHours.title, sections],
              [t.vouchers.open, t.vouchers.title, true],
              [t.loyalty.open, t.loyalty.title, sections],
              [t.waitlist.title, t.waitlist.title, manages],
              [t.reviews.open, t.reviews.title, true],
              [t.reports.open, t.reports.title, sections],
              [t.history.open, t.history.title, level === 'owner'],
              [t.navigation.settings, t.navigation.settings, sections],
              [t.messages.open, t.messages.title, manages],
              [orders, orders, sections],
              [t.businessMenu.shopSettings, t.businessMenu.shopSettings, false],
              [t.profile.open, t.profile.title, !manages],
              [lookWords[locale].look, lookWords[locale].look, true],
              [lookWords[locale].brand, lookWords[locale].brand, level === 'owner'],
              [t.changeSalon, t.salons.title, level === 'owner'],
            ] as const;
            const language = button(t.language + ': ' + LANGUAGE_NAMES[locale]);
            await language.click();
            await expect(button('UA · Українська')).toBeVisible();
            await inspect('language');
            await language.click();
            await inspect('menu');
            const menuLabels = await page
              .getByRole('button')
              .evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute('aria-label') ?? node.textContent?.trim()),
              );
            expect(menuLabels.sort()).toEqual(
              [
                ...(sections ? [t.businessMenu.share] : []),
                t.notifications.open,
                t.language + ': ' + LANGUAGE_NAMES[locale],
                ...entries.filter((entry) => entry[2]).map((entry) => entry[0]),
                t.signOut,
              ].sort(),
            );
            async function visit(name: string, destination: string, fromTab = false) {
              await test.step(name, async () => {
                await (fromTab ? tab(name) : button(name)).click();
                if (destination === t.businessMenu.orders.title)
                  await expect(ordersHeading(page)).toBeVisible();
                else if (destination) await expect(heading(destination).first()).toBeVisible();
                else await expect(page.getByTestId('calendar-date')).toBeVisible();
                if (name === t.businessMenu.teamAndHours && pro) {
                  await expect(page.getByText('EJ Colleague', { exact: true })).toBeVisible();
                }
                await inspect(name);
                if (name === t.businessMenu.teamAndHours) {
                  await button(t.schedule.teamOpen).click();
                  await expect(heading(t.schedule.teamTitle)).toBeVisible();
                  await inspect(t.schedule.teamOpen);
                  await button(t.schedule.back).click();
                }
                if (fromTab && name === t.shop.open) {
                  await openShopSettings(page);
                  await expect(heading(t.businessMenu.shopSettings)).toBeVisible();
                  await inspect(t.businessMenu.shopSettings);
                }
                if (name === t.changeSalon) await salonChoice.click();
                if (!(await tab(t.navigation.more).isVisible())) {
                  // Own screens lead back to the menu by its name.
                  await button(t.salon.back)
                    .or(button('‹ ' + t.navigation.more))
                    .click();
                }
                await menu();
              });
            }
            // The first group also covers bottom navigation and notifications.
            const split = Math.floor((entries.length - visibleTabs.length - 1) / 2);
            if (half === 'first') {
              for (const [name, destination] of visibleTabs) await visit(name, destination, true);
              await visit(t.notifications.open, t.notifications.title);
            }
            const group = half === 'first' ? entries.slice(0, split) : entries.slice(split);
            for (const [name, destination, allowed] of group) {
              if (allowed) await visit(name, destination);
              else await expect(button(name)).toHaveCount(0);
            }
            await button(t.signOut).click();
            await expect(page.getByRole('textbox', { name: t.signIn.contact })).toBeVisible();
            await inspect(t.signOut);
          }
        });
      }
    }
  });
}
