import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { openMessageRow } from './message-row';

const url = useAuditPreview();
const base = '**' + auditBase;
const conflict = { status: 409, json: { error: { code: 'VERSION_CONFLICT', message: 'Changed' } } };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, url());
});

test('the latest promo shown after a conflict cannot replace the draft on tap', async ({
  page,
}) => {
  const w = promoWords.pl;
  const promo = {
    id: 'one',
    code: 'LATO',
    percent: 20,
    amountGrosze: null,
    serviceIds: [],
    validUntil: null,
    version: 1,
    uses: 0,
    status: 'active',
    firstVisitOnly: false,
    oncePerClient: true,
    maxUses: null,
  };
  const latest = { ...promo, code: 'LATO25', percent: 25, version: 2 };
  const writes: unknown[] = [];
  await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
  await page.route(base + '/promo-codes', (r) =>
    r.fulfill({ json: [writes.length ? latest : promo] }),
  );
  await page.route(base + '/promo-codes/one', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? r.fulfill(conflict)
      : r.fulfill({ json: [{ ...latest, ...body, version: 3 }] });
  });
  await openBusinessMenu(page, pl.happyHours.open);
  await button(page, w.title).click();
  await page.getByRole('button', { name: /LATO/ }).click();
  const code = page.getByRole('textbox', { name: w.code, exact: true });
  await code.fill('WIOSNA');
  const save = button(page, pl.happyHours.save);
  await save.click();
  const preview = page.getByRole('button', { name: /LATO25/ });
  await expect(preview).toContainText('25 %');
  // Tap the card even when it is marked disabled, as on a phone.
  await preview.scrollIntoViewIfNeeded();
  const box = (await preview.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(code).toHaveValue('WIOSNA');
  await expect(preview).toBeDisabled();
  expect(writes).toHaveLength(1);
  await save.click();
  await expect(page.getByRole('button', { name: /WIOSNA/ })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ code: 'WIOSNA', version: 2, percent: 25 });
});

test('search a client and retry a conflicting note without losing text or tags', async ({
  page,
}) => {
  const c = pl.clients;
  const org = '**/v1/organizations/org';
  const client = { id: 'anna', name: 'Anna Kot', phone: '+48600100200', email: null };
  const detail = {
    ...client,
    version: 1,
    locale: 'pl',
    tags: ['VIP'],
    note: null,
    marketingConsent: null,
    visits: [],
    summary: {},
    products: { purchases: [], totals: [] },
  };
  const writes: unknown[] = [];
  await page.route(org + '/customers?*', (r) =>
    r.fulfill({
      json: new URL(r.request().url()).searchParams.get('search') === 'Kot' ? [client] : [],
    }),
  );
  await page.route(org + '/customers/tags', (r) => r.fulfill({ json: { tags: [] } }));
  await page.route(org + '/customers/anna', (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({ json: writes.length ? { ...detail, version: 2, note: 'Inna' } : detail });
    const body = r.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? r.fulfill(conflict)
      : r.fulfill({ json: { ...detail, ...body, version: 3 } });
  });
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  await page.getByLabel(c.search, { exact: true }).fill('Kot');
  await button(page, c.card + ': ' + client.name).click();
  await button(page, c.edit).click();
  const field = page.getByRole('textbox', { name: c.note });
  const note = 'Bez perfum';
  await field.fill(note);
  await button(page, c.save).click();
  await expect(page.getByText(c.conflict)).toBeVisible();
  await expect(field).toHaveValue(note);
  expect(writes).toHaveLength(1);
  await button(page, c.save).click();
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  expect(writes).toEqual([1, 2].map((version) => ({ version, note, tags: ['VIP'] })));
});

test('review reply keeps the draft alongside a concurrent response', async ({ page }) => {
  const r = pl.reviews;
  const review = {
    id: 'one',
    customerName: 'Maria',
    staffName: 'Jan',
    serviceName: 'Broda',
    visitStartAt: '2026-12-03T08:00:00Z',
    rating: 5,
    text: 'Super',
    updatedAt: '2026-12-03T12:00:00Z',
    repliedAt: null,
    reply: null,
  };
  const latest = { ...review, reply: 'Dziękujemy!', repliedAt: '2026-12-03T13:00:00Z' };
  const writes: unknown[] = [];
  await page.route(base + '/review-settings', (route) =>
    route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
  );
  await page.route(base + '/reviews*', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        count: 1,
        average: 5,
        stars: [],
        staff: [],
        services: [],
        unanswered: writes.length ? 0 : 1,
        nextBefore: null,
        items: [writes.length ? latest : review],
      },
    }),
  );
  await page.route(base + '/reviews/one/reply', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? route.fulfill(conflict)
      : route.fulfill({ json: { ...latest, reply: body.text, repliedAt: '2026-12-03T14:00:00Z' } });
  });
  await openBusinessMenu(page, r.open);
  await button(page, r.reply).click();
  const field = page.getByRole('textbox', { name: r.replyLabel });
  const text = 'Zapraszamy ponownie!';
  await field.fill(text);
  await button(page, r.replySave).click();
  await expect(page.getByText(r.replyConflict)).toBeVisible();
  await expect(page.getByText(latest.reply, { exact: true })).toBeVisible();
  await expect(field).toHaveValue(text);
  expect(writes).toHaveLength(1);
  await button(page, r.replySave).click();
  await expect(page.getByLabel(r.replyLabel + ': ' + text, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ text, expectedRepliedAt: latest.repliedAt });
});

test('retry a reminder after a connection loss with the last edited message', async ({ page }) => {
  const m = pl.messages;
  const writes: unknown[] = [];
  await page.route(base, (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    const body = route.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? route.abort('connectionreset')
      : route.fulfill({
          json: { ...body, reminderHoursBefore: 24, waitlistHoldMinutes: 0, version: 2 },
        });
  });
  await openBusinessMenu(page, m.open);
  await openMessageRow(page, m.rebook);
  await button(page, m.other).click();
  await page.getByRole('textbox', { name: m.rebookDays }).fill('30');
  await page.getByRole('switch', { name: m.rebookText }).check();
  const field = page.getByRole('textbox', { name: m.rebookText });
  const save = button(page, m.save);
  const initial = 'Zapraszamy';
  const revised = 'Zapraszamy ponownie!';
  await field.fill(initial);
  await save.click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(field).toHaveValue(initial);
  await field.fill(revised);
  await save.click();
  await expect(page.getByRole('status')).toHaveText(m.saved);
  expect(writes).toEqual(
    [initial, revised].map((rebookReminderText) => ({
      version: 1,
      rebookReminderDays: 30,
      rebookReminderText,
    })),
  );
});

test('retry marking notifications as read only for unread items', async ({ page }) => {
  const n = pl.notifications;
  const notice = {
    id: 'one',
    organizationId: 'org',
    appointmentId: null,
    type: 'appointment.cancelled',
    read: false,
    data: {
      locationId: 'loc',
      date: '2026-12-03',
      time: '09:00',
      staffName: 'Jan',
      serviceName: 'Broda',
      customerName: 'Maria',
      by: 'client',
    },
  };
  const read = { ...notice, id: 'two', read: true, data: { ...notice.data, customerName: 'Iga' } };
  const writes: unknown[] = [];
  await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [notice, read] }));
  await page.route('**/v1/me/notifications/read', (route) => {
    writes.push(route.request().postDataJSON());
    return writes.length === 1
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } },
        })
      : route.fulfill({ json: { updated: 1 } });
  });
  await openBusinessMenu(page, n.open);
  const all = button(page, n.readAll);
  await all.click();
  await expect(page.getByRole('button', { name: /Nowe: .*Maria/ })).toBeVisible();
  await expect(page.getByRole('listitem', { name: /Iga/ })).toBeVisible();
  await button(page, pl.retry).click();
  await expect(page.getByRole('listitem', { name: /Maria/ })).toBeVisible();
  await expect(all).toHaveCount(0);
  expect(writes).toEqual([{ ids: ['one'] }, { ids: ['one'] }]);
});
