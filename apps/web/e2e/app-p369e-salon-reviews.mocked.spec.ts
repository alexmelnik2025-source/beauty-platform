import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SalonReviews } from '../../mobile-business/src/api';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const base = '**' + auditBase;
const r = pl.reviews;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const empty: SalonReviews = {
  enabled: true,
  count: 0,
  average: null,
  stars: [0, 0, 0, 0, 0],
  unanswered: 0,
  staff: [],
  services: [],
  items: [],
  nextBefore: null,
};

test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });

async function twice(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await control.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

async function openReviews(page: Page, list: SalonReviews) {
  await installAuditSession(page, 'owner');
  let reads = 0;
  let renewals = 0;
  page.on('request', (request) => {
    if (reads === 1 && request.url().endsWith('/v1/auth/refresh')) renewals++;
  });
  await page.route(base + '/reviews', (route) => {
    reads++;
    if (reads === 1)
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } });
    if (reads === 2) return route.abort('connectionreset');
    return route.fulfill({ json: list });
  });
  const settings = { enabled: true, requestHours: 24, version: 3 };
  const changes: unknown[] = [];
  await page.route(base + '/review-settings', (route) => {
    if (route.request().method() === 'PUT') {
      changes.push(route.request().postDataJSON());
      settings.enabled = route.request().postDataJSON().enabled;
      list.enabled = settings.enabled;
      settings.version++;
    }
    return route.fulfill({ json: settings });
  });
  await page.goto(preview());
  await openBusinessMenu(page, r.open);
  const title = page.getByRole('heading', { name: r.title, exact: true });
  const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const initial = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(initial * 1.3, 1);
  const retry = button(page, pl.offline.retry);
  await expect(retry).toBeVisible();
  expect(renewals).toBe(1);
  await expect(page.getByText(r.none)).toHaveCount(0);
  await twice(retry);
  await expect(retry).toBeHidden();
  await expect.poll(() => reads).toBe(3);
  return changes;
}

test('reconcile a disputed reply in the unanswered list and keep it when hiding reviews', async ({
  page,
}) => {
  const first = {
    id: 'long',
    rating: 5,
    customerName: 'Ewa',
    customerId: 'ewa',
    appointmentId: 'visit',
    staffId: 'staff',
    staffName: 'Anna',
    serviceName: 'Broda',
    visitStartAt: '2026-12-01T10:00:00Z',
    createdAt: '2026-12-01T11:00:00Z',
    updatedAt: '2026-12-01T11:00:00Z',
    text: 'Bardzo polecam! ' + 'Fantastycznie'.repeat(70) + ' Do zobaczenia!',
    reply: null,
    repliedAt: null,
  };
  const other = {
    ...first,
    id: 'older',
    appointmentId: 'previous',
    customerName: 'Jan',
    customerId: 'jan',
    text: 'Dobry efekt',
    reply: 'Dziękujemy, Janie!',
    repliedAt: '2026-12-01T12:00:00Z',
  };
  const list: SalonReviews = {
    ...empty,
    items: [first, other],
    count: 2,
    average: 5,
    stars: [0, 0, 0, 0, 2],
    unanswered: 1,
  };
  const changes = await openReviews(page, list);
  const latest = { ...first, updatedAt: '2026-12-02T10:00:00Z', text: first.text + ' Wrócę.' };
  const answer = 'Dziękujemy za wizytę, Ewo!';
  const writes: unknown[] = [];
  await page.route(base + '/reviews?unanswered=true', (route) =>
    route.fulfill({ json: { ...list, items: list.items.filter((item) => !item.reply) } }),
  );
  await page.route(base + '/reviews/long/reply', (route) => {
    writes.push({ method: route.request().method(), body: route.request().postDataJSON() });
    if (writes.length === 1) {
      list.items[0] = latest;
      return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    }
    // The server committed the reply but failed to return its confirmation.
    list.items[0] = { ...latest, reply: answer, repliedAt: '2026-12-03T10:00:00Z' };
    list.unanswered = 0;
    return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
  });
  const row = page.getByRole('group', { name: /Ewa/ });
  await expectAuditTextFits(row.getByText(first.text, { exact: true }));
  await expect(page.getByText(other.reply)).toBeVisible();
  await button(page, r.options).click();
  const unanswered = (n: string) => button(page, fill(r.unanswered, { n }));
  await unanswered('1').click();
  await expect(page.getByText(other.text)).toHaveCount(0);
  await row.getByRole('button', { name: r.reply, exact: true }).click();
  const field = row.getByRole('textbox', { name: r.replyLabel });
  await field.fill(answer);
  const save = button(page, r.replySave);
  await twice(save);
  await expect(row.getByText(r.replyConflict)).toBeVisible();
  await expectAuditTextFits(row.getByText(latest.text, { exact: true }));
  await expect(field).toHaveValue(answer);
  expect(writes).toHaveLength(1);
  await twice(save);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveValue(answer);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: r.none })).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(writes).toEqual(
    [first, latest].map((review) => ({
      method: 'PUT',
      body: { text: answer, expectedUpdatedAt: review.updatedAt, expectedRepliedAt: null },
    })),
  );
  await unanswered('0').click();
  await expect(row.getByText(answer)).toBeVisible();
  await button(page, r.dontCollect).click();
  await twice(button(page, r.save));
  await expect(page.getByText(r.saved)).toBeVisible();
  expect(changes).toEqual([{ enabled: false, version: 3, requestHours: 24 }]);
  await button(page, r.back).click();
  await openBusinessMenu(page, r.open);
  await expect(row.getByText(answer)).toBeVisible();
  await expect(page.getByText(other.reply)).toBeVisible();
  await button(page, r.options).click();
  await expect(button(page, r.dontCollect)).toHaveAttribute('aria-pressed', 'true');
});

test('distinguish an empty salon from failed reads and keep the empty state after reopening', async ({
  page,
}) => {
  await openReviews(page, { ...empty });
  const none = page.getByRole('status').filter({ hasText: r.none });
  await expectAuditTextFits(none);
  await button(page, r.options).click();
  await expect(button(page, r.collect)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, r.csv)).toHaveCount(0);
  await button(page, r.back).click();
  await openBusinessMenu(page, r.open);
  await expect(none).toBeVisible();
  await expect(button(page, r.reply)).toHaveCount(0);
  await expect(button(page, r.more)).toHaveCount(0);
});
