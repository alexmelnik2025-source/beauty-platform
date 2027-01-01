import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

async function scale(page: Page, title: string) {
  const heading = page.getByRole('heading', { name: title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
  await expectAuditTextFits(heading);
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
  await expect(page.locator('body')).not.toContainText(
    /\b(?:reviews|blocks|guard)\.\w+|\{\w+\}|\bundefined\b/,
  );
  for (const item of await page
    .locator(':is([role=button],[role=alert],[role=status],[role=checkbox],[role=radio]):visible')
    .all()) {
    await expectAuditTextFits(item);
  }
}

async function keyboard(page: Page, input: Locator, value: string, action: string) {
  await input.fill(value);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  const save = button(page, action);
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => {
      const a = await input.boundingBox(),
        b = await save.boundingBox();
      return a && b && a.y + a.height <= b.y;
    })
    .toBe(true);
}

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    const role = (width === 320) === (locale === 'pl' || locale === 'uk') ? 'owner' : 'staff';
    test.describe('AS ' + locale + ' ' + width + ' ' + role, () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      async function menu(page: Page) {
        await page.goto(preview());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      }
      test('reviews: retry, role access and reply or empty state', async ({ page }) => {
        const r = t.reviews;
        await installAuditSession(page, role);
        let failed = false;
        const review = {
          id: 'one',
          rating: 5,
          text: 'Super',
          reply: null,
          staffName: 'Anna',
          customerName: 'Jan',
          serviceName: 'Broda',
          visitStartAt: '2026-12-01T10:00:00Z',
        };
        await page.route(base + '/review-settings', (route) =>
          route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
        );
        await page.route(base + '/reviews', (route) => {
          if (!failed) {
            failed = true;
            return route.abort();
          }
          return route.fulfill({
            json: {
              items: [review],
              count: 1,
              average: 5,
              stars: [0, 0, 0, 0, 1],
              unanswered: 1,
              staff: [],
              services: [],
              enabled: true,
              nextBefore: 'next',
            },
          });
        });
        let attempts = 0;
        await page.route(base + '/reviews?before=next', (route) =>
          ++attempts === 1
            ? route.fulfill({ status: 400, json: {} })
            : route.fulfill({
                json: {
                  items: [{ ...review, id: 'two', rating: 4, text: 'Bravo' }],
                  count: 2,
                  average: 4.5,
                  stars: [0, 0, 0, 1, 1],
                  unanswered: 2,
                  staff: [],
                  services: [],
                  enabled: true,
                  nextBefore: null,
                },
              }),
        );
        await page.route(base + '/reviews?rating=4', (route) =>
          route.fulfill({
            json: {
              items: [],
              stars: [0, 0, 0, 0, 1],
              average: null,
              count: 0,
              unanswered: 0,
              staff: [],
              services: [],
              enabled: true,
              nextBefore: null,
            },
          }),
        );
        await page.route(base + '/reviews/one/reply', (route) => route.abort());
        await menu(page);
        if (role === 'staff') await expect(button(page, t.guard.open)).toHaveCount(0);
        await button(page, r.open).click();
        await button(page, t.offline.retry).click();
        await scale(page, r.title);
        await button(page, r.more).click();
        await expect(page.getByRole('alert')).toHaveText(t.error.generic);
        expect((await page.getByRole('alert').boundingBox())!.y).toBeGreaterThan(
          (await page.getByText('Super', { exact: true }).boundingBox())!.y,
        );
        await button(page, t.day.refresh).click();
        await expect(page.getByText('Bravo')).toBeVisible();
        await fits(page);
        if (role === 'staff') {
          await expect(button(page, r.reply)).toHaveCount(0);
          await button(page, r.options).click();
          await expect(button(page, r.csv)).toHaveCount(0);
          await expect(page.getByText(r.settings, { exact: true })).toHaveCount(0);
          await button(page, '★ 4 (1)').click();
          await expect(page.getByText(r.none, { exact: true })).toBeVisible();
          return;
        }
        await button(page, r.reply).first().click();
        const input = field(page, r.replyLabel);
        await keyboard(page, input, ' ', r.replySave);
        await button(page, r.replySave).click();
        await expect(input).toHaveAccessibleDescription('! ' + r.replyRequired);
        await input.fill('Dziękujemy!');
        await button(page, r.replySave).click();
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(input).toHaveValue('Dziękujemy!');
      });
      test('block: search, required reason and failed submission', async ({ page }) => {
        const b = t.blocks;
        await installAuditSession(page, role, { blockOwnTime: true });
        await page.clock.setFixedTime(new Date('2027-01-04T08:00:00Z'));
        if (role === 'owner')
          await page.route(base + '/staff', (route) =>
            route.fulfill({
              json: ['Anna', 'Beata', 'Celina', 'Dorota'].map((displayName, i) => ({
                displayName,
                id: 's' + i,
                active: true,
              })),
            }),
          );
        const writes: unknown[] = [];
        await page.route(base + '/time-blocks', (route) => {
          if (route.request().method() === 'GET') return route.fallback();
          writes.push(route.request().postDataJSON());
          return route.abort();
        });
        await page.goto(preview());
        await button(page, t.day.actions).click();
        await button(page, b.add).click();
        await scale(page, b.add);
        if (role === 'owner') {
          await button(page, b.who + ' · Anna').click();
          const search = field(page, t.fieldHints.search);
          await search.fill('zzz');
          await expect(page.getByText(b.noResults, { exact: true })).toBeVisible();
          await search.fill('oro');
          await button(page, 'Dorota').click();
        } else await expect(page.getByText(b.who + ' · Anna', { exact: true })).toBeVisible();
        await button(page, b.repeat).click();
        await button(page, b.once).click();
        await button(page, b.save).click();
        const input = field(page, b.reason);
        await expect(input).toHaveAttribute('aria-required', 'true');
        await expect(input).toHaveAccessibleDescription('! ' + b.reasonRequired);
        await fits(page);
        await keyboard(page, input, 'Przerwa', b.save);
        await button(page, b.save).click();
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(input).toHaveValue('Przerwa');
        expect(writes).toEqual([
          expect.objectContaining({
            staffId: role === 'owner' ? 's3' : 'staff',
            reason: 'Przerwa',
          }),
        ]);
      });
      test('guard: rules, release note, retry and empty list', async ({ page }) => {
        const g = t.guard,
          path = base + '/cancellation-guard';
        await installAuditSession(page, role, { manageSettings: true });
        await page.route(path, (route) =>
          route.fulfill({
            json: {
              enabled: true,
              maxChanges: 2,
              windowHours: 48,
              lateCancelMinutes: null,
              maxNoShows: 1,
              action: 'approval',
              version: 1,
            },
          }),
        );
        const client = {
          customerId: 'one',
          name: 'Aleksandra Kowalska',
          reasons: ['no_shows'],
          noShows: 2,
          noShowAmountGrosze: 0,
        };
        let writes = 0;
        await page.route(path + '/clients', (route) =>
          route.fulfill({ json: { currency: 'PLN', items: writes >= 3 ? [] : [client] } }),
        );
        await page.route(path + '/clients/one/release', (route) => {
          writes++;
          if (writes === 1)
            return route.fulfill({
              status: 400,
              json: {
                error: {
                  code: 'VALIDATION_ERROR',
                  details: [{ path: 'note', message: 'invalid' }],
                },
              },
            });
          if (writes === 2) return route.abort();
          return route.fulfill({ json: client });
        });
        await menu(page);
        await button(page, g.open).click();
        await scale(page, g.title);
        await button(page, g.rulesChange).click();
        await field(page, g.changes).fill('0');
        await button(page, g.rulesSave).click();
        await expect(field(page, g.changes)).toHaveAccessibleDescription('! ' + g.problem.changes);
        await fits(page);
        // The old value again: nothing to save, the rules can be closed.
        await field(page, g.changes).fill('2');
        await expect(button(page, g.rulesSave)).toHaveCount(0);
        await button(page, g.cancel).click();
        await button(page, fill(g.releaseOne, { name: client.name })).click();
        const note = field(page, fill(g.note, { currency: 'zł' }));
        await keyboard(page, note, 'X'.repeat(501), g.releaseYes);
        await expect(note).toHaveAccessibleDescription('! ' + t.messages.badText);
        await expect(button(page, g.releaseYes)).toBeDisabled();
        await note.fill('OK');
        await button(page, g.releaseYes).click();
        await expect(note).toHaveAccessibleDescription('! ' + t.error.generic);
        await expect(button(page, g.releaseYes)).toBeEnabled();
        await button(page, g.releaseYes).click();
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(note).toHaveValue('OK');
        await button(page, g.releaseYes).click();
        await expect(page.getByText(g.none, { exact: true })).toBeVisible();
        expect(writes).toBe(3);
      });
    });
  }
