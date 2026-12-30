import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { pickLastDay, saveDates } from './schedule-form';

/** Owner 26.12.2026: blocked time may lie over visits, after a warning. */

const url = useAuditPreview();
const date = '2027-01-04';
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const refusal = (affectedCount?: number) => ({
  status: 409,
  json: { affectedCount, error: { code: 'APPOINTMENTS_IN_THE_WAY' } },
});

async function open(page: Page, blocks: object[] = []) {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
  const staff = {
    id: 'staff',
    active: true,
    displayName: 'Anna',
    days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }],
  };
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [staff],
        timeOff: [],
        appointments: [],
        blocks,
      },
    }),
  );
}

/** A server that refuses without the flag and saves once per key with it. */
async function server(page: Page, path: string, count: number | undefined, lost = false) {
  const sent: { body: Record<string, unknown>; key?: string }[] = [];
  const saved = new Map<string, object>();
  await page.route(base + path, (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const body = r.request().postDataJSON();
    const key = r.request().headers()['idempotency-key'];
    sent.push({ body, key });
    if (!body.allowAppointments) return r.fulfill(refusal(count));
    const first = !saved.has(key!);
    saved.set(key!, body);
    if (lost && first) return r.abort();
    return r.fulfill({ status: 201, json: { ...body, id: 'b', items: [body], skippedDates: [] } });
  });
  return { sent, saved };
}

for (const locale of ['ru', 'pl', 'en', 'uk'] as const) {
  const t = DICTIONARIES[locale];
  const b = t.blocks;
  test.describe(locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 390, height: 844 } });

    test('go back keeps the form; block anyway repeats it with the flag', async ({ page }) => {
      await open(page);
      const { sent, saved } = await server(page, '/time-blocks', 3);
      await page.goto(url());
      await button(page, t.day.actions).click();
      await button(page, b.add).click();
      const reason = page.getByRole('textbox', { name: b.reason });
      await reason.fill('Lunch');
      await button(page, b.save).click();
      const text = page.getByText(fill(b.visitsText, { count: '3' }), { exact: true });
      await expect(page.getByText(b.visitsTitle, { exact: true })).toBeVisible();
      await expect(text).toBeVisible();
      await button(page, b.goBack).click();
      await expect(text).toHaveCount(0);
      await expect(reason).toHaveValue('Lunch');
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(saved.size).toBe(0);

      await button(page, b.save).click();
      await button(page, b.blockAnyway).click();
      await expect(page.getByText(b.added, { exact: true })).toBeVisible();
      expect(sent.map((s) => s.body.allowAppointments)).toEqual([undefined, undefined, true]);
      expect(sent[2]!.body).toEqual({ ...sent[1]!.body, allowAppointments: true });
      // Another body never travels under a used key.
      expect(sent[2]!.key).not.toBe(sent[1]!.key);
      expect(saved.size).toBe(1);
    });
  });
}

const t = DICTIONARIES.pl;
const b = t.blocks;
test.describe('requests', () => {
  test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 800 } });

  for (const weekly of [false, true])
    test(`a lost answer and a retry make one ${weekly ? 'series' : 'block'}`, async ({ page }) => {
      await open(page);
      const { sent, saved } = await server(
        page,
        '/time-blocks' + (weekly ? '/series' : ''),
        undefined,
        true,
      );
      await page.goto(url());
      await button(page, t.day.actions).click();
      await button(page, b.add).click();
      if (weekly) await button(page, b.repeat).click();
      await page.getByRole('textbox', { name: b.reason }).fill('Lunch');
      await button(page, b.save).click();
      await expect(page.getByText(b.visitsTextUnknown, { exact: true })).toBeVisible();
      await button(page, b.blockAnyway).dblclick();
      await expect(page.getByTestId('offline-banner')).toBeVisible();
      // Already agreed: the same request again, without a second question.
      await button(page, b.save).click();
      await expect(button(page, b.save)).toHaveCount(0);
      await expect(page.getByText(b.visitsTitle, { exact: true })).toHaveCount(0);
      expect(sent).toHaveLength(3);
      expect(sent[2]).toEqual(sent[1]);
      expect(saved.size).toBe(1);
    });

  test('another time after agreeing asks again', async ({ page }) => {
    await open(page);
    const { sent } = await server(page, '/time-blocks', 1, true);
    await page.goto(url());
    await button(page, t.day.actions).click();
    await button(page, b.add).click();
    await page.getByRole('textbox', { name: b.reason }).fill('Lunch');
    await button(page, b.save).click();
    await button(page, b.blockAnyway).click();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await button(page, `${b.to}: ${b.later}`).click();
    await button(page, b.save).click();
    await expect(page.getByText(b.visitsTitle, { exact: true })).toBeVisible();
    expect(sent.at(-1)!.body.allowAppointments).toBeUndefined();
  });

  test('changing a block asks, keeps the edit and survives a lost answer', async ({ page }) => {
    const block = {
      id: 'rest',
      locationId: 'l',
      staffId: 'staff',
      start: date + 'T09:00:00.000Z',
      end: date + 'T10:00:00.000Z',
      date,
      time: '10:00',
      reason: 'Obiad',
      seriesId: null,
      version: 4,
      deleted: false,
      updatedAt: date + 'T07:00:00.000Z',
    };
    await open(page, [block]);
    await page.route(base + '/time-blocks?*', (r) => r.fulfill({ json: [block] }));
    const sent: Record<string, unknown>[] = [];
    await page.route(base + '/time-blocks/rest', (r) => {
      const body = r.request().postDataJSON();
      sent.push(body);
      if (!body.allowAppointments) return r.fulfill(refusal(1));
      if (sent.length === 2) return r.abort();
      return r.fulfill({ json: { ...block, ...body, version: 5 } });
    });
    await page.goto(url());
    await button(page, `${b.title} · Obiad 10:00–11:00`).click();
    const reason = page.getByRole('textbox', { name: t.touch.optionalReason });
    await reason.fill('Szkolenie');
    await button(page, t.salon.save).click();
    await expect(page.getByText(fill(b.visitsText, { count: '1' }), { exact: true })).toBeVisible();
    await button(page, b.blockAnyway).click();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expect(reason).toHaveValue('Szkolenie');
    await button(page, t.salon.save).click();
    await expect(page.getByText(t.touch.saved, { exact: true })).toBeVisible();
    expect(sent.map((s) => [s.version, s.allowAppointments])).toEqual([
      [4, undefined],
      [4, true],
      [4, true],
    ]);
  });

  test('a whole day blocked over visits warns too and is saved once', async ({ page }) => {
    await open(page);
    const sent: Record<string, unknown>[] = [];
    await page.route(base + '/time-blocks', (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      const body = r.request().postDataJSON();
      sent.push(body);
      return body.allowAppointments
        ? r.fulfill({ status: 201, json: { id: 'day' } })
        : r.fulfill(refusal(2));
    });
    await page.goto(url());
    await page.getByTestId('free-09:00').click({ position: { x: 10, y: 5 } });
    await expect(button(page, t.touch.absence)).toHaveCount(0);
    await button(page, b.add).click();
    await button(page, t.touch.wholeDay).click();
    await button(page, t.salon.save).click();
    await expect(page.getByText(fill(b.visitsText, { count: '2' }), { exact: true })).toBeVisible();
    await button(page, b.blockAnyway).click();
    await expect(page.getByText(t.touch.saved, { exact: true })).toBeVisible();
    const day = {
      staffId: 'staff',
      start: date + 'T00:00:00+01:00',
      end: '2027-01-05T00:00:00+01:00',
      reason: '',
    };
    expect(sent).toEqual([day, { ...day, allowAppointments: true }]);
  });

  test('days off from the schedule warn too and keep the form', async ({ page }) => {
    await open(page);
    await page.route(base + '/staff', (r) =>
      r.fulfill({ json: [{ id: 'staff', displayName: 'Anna', active: true, sortOrder: 0 }] }),
    );
    await page.route(base + '/staff/staff/working-hours', (r) =>
      r.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
    );
    const sent: Record<string, unknown>[] = [];
    await page.route(base + '/staff/staff/time-off', (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: [] });
      const body = r.request().postDataJSON();
      sent.push(body);
      return body.checkAppointments
        ? r.fulfill(refusal(2))
        : r.fulfill({ status: 201, json: { ...body, id: 'off' } });
    });
    await page.goto(url());
    await openBusinessMenu(page, t.businessMenu.teamAndHours);
    await button(page, t.schedule.teamOpen).click();
    await button(page, 'Anna').click();
    await button(page, t.schedule.absence).click();
    await pickLastDay(page);
    const note = page.getByRole('textbox', { name: t.schedule.note, exact: true });
    await note.fill('Urlop');
    await saveDates(page).click();
    const text = page.getByText(fill(b.visitsText, { count: '2' }), { exact: true });
    await expect(text).toBeVisible();
    await button(page, b.goBack).click();
    await expect(text).toHaveCount(0);
    await expect(note).toHaveValue('Urlop');
    await saveDates(page).click();
    await button(page, b.blockAnyway).click();
    await expect(page.getByText(t.schedule.added, { exact: true })).toBeVisible();
    expect(sent.map((body) => body.checkAppointments)).toEqual([true, true, undefined]);
    expect({ ...sent[2], checkAppointments: true }).toEqual(sent[1]);
  });
});
