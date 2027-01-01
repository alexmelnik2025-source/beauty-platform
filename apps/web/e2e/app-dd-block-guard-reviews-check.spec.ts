import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function checkAction(page: Page, name: string) {
  const control = button(page, name);
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
}
async function scale(page: Page, title: string) {
  const heading = page.getByRole('heading', { name: title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
}

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale],
      b = t.blocks,
      g = t.guard,
      r = t.reviews;
    test.describe('DD ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      test.beforeEach(async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.clock.setFixedTime(new Date('2027-01-04T08:00:00Z'));
      });
      async function menu(page: Page, name: string) {
        await page.goto(url());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(page, name).click();
      }
      test('lost block response does not duplicate an existing write', async ({ page }) => {
        const weekly = width === 390;
        let posts = 0;
        const rows: object[] = [];
        await page.route(base + '/time-blocks?*', (route) => route.fulfill({ json: rows }));
        await page.route(base + '/time-blocks' + (weekly ? '/series' : ''), (route) => {
          posts++;
          const data = route.request().postDataJSON();
          rows.push({
            ...data,
            id: 'new',
            seriesId: weekly ? 'series' : null,
            date: '2027-01-04',
            version: 1,
          });
          return route.abort();
        });
        await page.goto(url());
        await button(page, t.day.actions).click();
        await button(page, b.add).click();
        await scale(page, b.add);
        if (weekly) await button(page, b.repeat).click();
        await page.getByRole('textbox', { name: b.reason }).fill('Lunch');
        await button(page, b.save).click();
        await expect(page.getByTestId('offline-banner')).toBeVisible();
        await checkAction(page, b.save);
        await button(page, b.save).click();
        await expect(page.getByText(b.added, { exact: true })).toBeVisible();
        expect(posts).toBe(1);
      });
      test('partial guard read, lost release and failed list refresh', async ({ page }) => {
        const path = base + '/cancellation-guard';
        let rules = 0,
          lists = 0,
          releases = 0;
        const client = {
          customerId: 'one',
          name: 'Jan',
          reasons: ['no_shows'],
          noShows: 2,
          noShowAmountGrosze: 0,
          releasedAt: null,
        };
        await page.route(path, (route) => {
          rules++;
          return route.fulfill({
            json: {
              enabled: true,
              maxChanges: 2,
              windowHours: 48,
              lateCancelMinutes: null,
              maxNoShows: 1,
              action: 'approval',
              version: 1,
            },
          });
        });
        await page.route(path + '/clients', (route) => {
          lists++;
          if (lists === 1 || lists === 4) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({ json: { currency: 'PLN', items: releases ? [] : [client] } });
        });
        await page.route(path + '/clients/one/release', (route) => {
          releases++;
          expect(route.request().postDataJSON().note).toBe('OK');
          return route.abort();
        });
        await menu(page, g.open);
        await scale(page, g.title);
        await expect(button(page, g.rulesChange)).toBeVisible();
        await checkAction(page, t.day.refresh);
        await button(page, t.day.refresh).click();
        await button(page, fill(g.releaseOne, { name: 'Jan' })).click();
        const note = page.getByRole('textbox', { name: fill(g.note, { currency: 'zł' }) });
        await note.fill('OK');
        await button(page, g.releaseYes).click();
        await expect(page.getByTestId('offline-banner')).toBeVisible();
        await expect(note).toHaveValue('OK');
        await checkAction(page, g.releaseYes);
        await button(page, g.releaseYes).click();
        await expect(page.getByText(g.released, { exact: true })).toBeVisible();
        await expect(button(page, t.day.refresh)).toBeEnabled();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await button(page, t.day.refresh).click();
        await expect(button(page, t.day.refresh)).toBeHidden();
        await expect(page.getByText(g.none, { exact: true })).toBeVisible();
        expect({ rules, lists, releases }).toEqual({ rules: 1, lists: 5, releases: 1 });
      });
      test('review settings retain selection and reply is published only once', async ({
        page,
      }) => {
        let settings = { enabled: true, requestHours: 24, version: 1 };
        const writes: number[] = [];
        let replies = 0;
        const review = {
          id: 'one',
          rating: 5,
          text: 'Super',
          staffName: 'Ola',
          customerName: 'Jan',
          serviceName: 'Cut',
          visitStartAt: '2026-12-01T10:00:00Z',
        };
        await page.route(base + '/reviews', (route) =>
          route.fulfill({
            json: {
              items: [{ ...review, reply: replies ? 'Thanks' : null }],
              enabled: true,
              count: 1,
              average: 5,
              stars: [0, 0, 0, 0, 1],
              unanswered: replies ? 0 : 1,
              staff: [],
              services: [],
              nextBefore: null,
            },
          }),
        );
        await page.route(base + '/reviews/one/reply', (route) => {
          replies++;
          return route.abort();
        });
        await page.route(base + '/review-settings', (route) => {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON();
            writes.push(body.version);
            settings = { ...body, version: body.version + 1 };
            if (writes.length === 1) {
              if (width === 320) return route.abort();
              settings.requestHours = 12;
              return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
            }
          }
          return route.fulfill({ json: settings });
        });
        await menu(page, r.open);
        await scale(page, r.title);
        await button(page, r.options).click();
        const three = button(page, fill(r.hoursLabel, { n: '3' }));
        await three.click();
        await button(page, r.save).click();
        if (width === 320) await expect(page.getByTestId('offline-banner')).toBeVisible();
        else await expect(page.getByText(r.conflict, { exact: true })).toBeVisible();
        await expect(three).toHaveAttribute('aria-pressed', 'true');
        await checkAction(page, r.save);
        await button(page, r.save).click();
        await expect(page.getByText(r.saved, { exact: true })).toBeVisible();
        expect(writes).toEqual(width === 320 ? [1] : [1, 2]);
        expect(settings.requestHours).toBe(3);
        await button(page, r.options).click();
        await button(page, r.reply).click();
        const text = page.getByRole('textbox', { name: r.replyLabel });
        await text.fill('Thanks');
        await button(page, r.replySave).click();
        await expect(page.getByTestId('offline-banner')).toBeVisible();
        await expect(text).toHaveValue('Thanks');
        await checkAction(page, r.replySave);
        await button(page, r.replySave).click();
        await expect(page.getByText('Thanks', { exact: true })).toBeVisible();
        expect(replies).toBe(1);
      });
    });
  }

test('block edit uses the refreshed version, then reconciles lost PATCH and DELETE responses', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const date = '2027-01-04';
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  const staff = {
    id: 'staff',
    displayName: 'Anna',
    active: true,
    days: [{ date, intervals: [{ start: '09:00', end: '13:00' }] }],
  };
  let block = {
    id: 'pause',
    date,
    staffId: staff.id,
    reason: 'Lunch',
    start: date + 'T10:00:00+01:00',
    end: date + 'T11:00:00+01:00',
    version: 1,
  };
  let deletes = 0;
  const versions: number[] = [];
  await page.route(base + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [staff],
        timeOff: [],
        appointments: [],
        blocks: deletes ? [] : [block],
      },
    }),
  );
  await page.route(base + '/time-blocks?*', (route) =>
    route.fulfill({ json: deletes ? [] : [block] }),
  );
  await page.route(base + '/time-blocks/pause', (route) => {
    if (route.request().method() === 'DELETE')
      return ++deletes === 1 ? route.abort() : route.fulfill({ status: 404, json: {} });
    const body = route.request().postDataJSON();
    versions.push(body.version);
    if (versions.length === 1) {
      block = { ...block, reason: 'Training', version: 2 };
      return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    }
    block = { ...block, ...body, version: 3 };
    return route.abort();
  });
  await page.goto(url());
  const slot = page.getByRole('button', { name: /10:00–11:00/ });
  await slot.click();
  const reason = page.getByRole('textbox', { name: t.touch.optionalReason });
  await reason.fill('Meeting');
  const save = button(page, t.salon.save);
  await save.click();
  await expect(page.getByText(t.rights.changedMeanwhile)).toBeVisible();
  await expect(reason).toHaveValue('Meeting');
  await save.click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await save.click();
  await expect(page.getByText(t.touch.saved, { exact: true })).toBeVisible();
  expect(versions).toEqual([1, 2]);
  await slot.click();
  await button(page, t.schedule.remove).click();
  await button(page, t.schedule.yes).click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await button(page, t.schedule.yes).click();
  await expect(page.getByText(t.blocks.removed, { exact: true })).toBeVisible();
  expect(deletes).toBe(2);
});
