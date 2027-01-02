import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { waitlistChanged } from '../../mobile-business/src/waitlist';
import { chosenTime, openDetails, openNewClient } from './new-visit';

const preview = useAuditPreview();
const date = '2027-01-15';
const base = '**' + auditBase;
const stamp = (time: string) => date + 'T' + time + ':00+01:00';
const staff = Array.from({ length: 15 }, (_, i) => ({
  id: 's' + i,
  displayName: 'Mistrz ' + (i + 1),
  active: true,
  sortOrder: i,
  serviceIds: ['cut'],
  days: [{ date, intervals: [{ start: '09:00', end: '18:00' }] }],
}));
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  sortOrder: 0,
  durationMinutes: 30,
  priceGrosze: 9000,
  staffIds: staff.map((s) => s.id),
};
const client = { name: 'Ewa Nowak', phone: '+48600500400', email: 'ewa@example.com' };
const last = staff[14]!;
const column = (page: Page, id: string) => page.getByTestId('calendar-column-' + id);
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

function visit(i: number, person: typeof last, hour: string) {
  const end = stamp(hour + ':30');
  return {
    id: 'v' + i,
    staff: person,
    service,
    date,
    time: hour + ':00',
    start: stamp(hour + ':00'),
    end,
    blockedUntil: end,
    customer: { id: 'c' + i, name: 'Klient ' + i },
    status: 'confirmed',
    version: 3,
    durationMinutes: 30,
    source: 'manual',
    priceGrosze: 9000,
    tipGrosze: 0,
  };
}

test.use({
  viewport: { width: 390, height: 820 },
  hasTouch: true,
  isMobile: true,
  locale: 'pl-PL',
});
async function openDay(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
  await installAuditSession(page, 'owner');
  const appointments = staff.flatMap((s, i) =>
    ['09', '10', '11', '12'].map((h, j) => visit(i * 4 + j, s, h)),
  );
  const blocks: unknown[] = [];
  const entry = {
    ...client,
    id: 'waiting',
    date,
    createdAt: stamp('08:00'),
    status: 'waiting',
    staffId: last.id,
    staffName: last.displayName,
    serviceId: service.id,
    serviceName: service.name,
  };
  await page.route(base + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route(base + '/time-blocks?*', (r) => r.fulfill({ json: blocks }));
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        staff,
        appointments,
        blocks,
        timeOff: [],
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
      },
    }),
  );
  await page.route(base + '/waitlist?*', (r) =>
    r.fulfill({ json: { from: date, items: [entry] } }),
  );
  await page.goto(preview());
  await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(15);
  await expect(page.getByTestId(/^calendar-visit-/)).toHaveCount(60);
  return { appointments, blocks, entry };
}

test('move a visit between the last two columns after scrolling horizontally', async ({ page }) => {
  const { appointments } = await openDay(page);
  const moves: unknown[] = [];
  await page.route(base + '/appointments/v54/reschedule', (r) => {
    moves.push(r.request().postDataJSON());
    const moved = { ...visit(54, last, '13'), version: 4 };
    appointments[54] = moved;
    return r.fulfill({ json: moved });
  });
  const target = column(page, last.id);
  const source = column(page, 's13').getByTestId('calendar-visit-v54');
  await target.getByTestId('calendar-visit-v59').scrollIntoViewIfNeeded();
  await expect(source).toBeInViewport({ ratio: 1 });
  const input = await page.context().newCDPSession(page);
  try {
    const from = (await source.boundingBox())!;
    const to = (await target.boundingBox())!;
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from.x + 30, y: from.y + 9 }],
    });
    const lifted = page.getByTestId('calendar-lifted');
    await expect(lifted).toContainText('Klient 54');
    const destination = (await target.getByTestId('calendar-visit-v59').boundingBox())!;
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: to.x + 30, y: from.y + 9 + 2 * (destination.y - from.y) }],
    });
    await expect(lifted).toContainText('13:00–13:30');
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await input.detach();
  }
  await expect.poll(() => moves).toEqual([{ start: stamp('13:00'), staffId: last.id, version: 3 }]);
  await expect(source).toHaveCount(0);
  await expect(target.getByTestId('calendar-visit-v54')).toContainText('13:00–13:30');
  await expect(page.getByTestId(/^calendar-visit-/)).toHaveCount(60);
});

test('block a free half hour only for the last specialist', async ({ page }) => {
  const { blocks } = await openDay(page);
  await page.route(base + '/time-blocks', (r) => {
    const block = { ...r.request().postDataJSON(), id: 'lunch', date, version: 1 };
    blocks.push(block);
    return r.fulfill({ json: block, status: 201 });
  });
  const target = column(page, last.id);
  await target.getByTestId('free-11:30').click({ position: { x: 20, y: 4 } });
  await button(page, pl.blocks.add).click();
  await button(page, pl.salon.save).click();
  await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
  expect(blocks).toMatchObject([{ staffId: last.id, start: stamp('11:30'), end: stamp('12:00') }]);
  await expect(
    target.getByRole('button', { name: pl.blocks.title + ' 11:30–12:00' }),
  ).toBeVisible();
  await expect(column(page, 's13').getByTestId('free-11:30')).toBeVisible();
});

for (const origin of ['calendar', 'waitlist', 'stale waitlist']) {
  const title =
    origin === 'stale waitlist'
      ? 'do not book twice when a newer booked row follows a stale waiting row'
      : 'create a visit from the ' + origin + ' in column 15';
  test(title, async ({ page }) => {
    const { appointments, entry } = await openDay(page);
    const n = pl.newVisit;
    const writes: unknown[] = [];
    const saved = { ...visit(60, last, '13'), customer: { ...client, id: 'c60' } };
    await page.route('**/v1/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
    await page.route(base + '/availability?*', (r) =>
      r.fulfill({
        json: {
          durationMinutes: 30,
          slots: [{ date, time: '13:00', start: saved.start, staffIds: [last.id] }],
        },
      }),
    );
    await page.route(base + '/appointments', (r) => {
      writes.push(r.request().postDataJSON());
      appointments.push(saved);
      return r.fulfill({ json: saved, status: 201 });
    });
    await page.route(base + '/appointments/v60', (r) => r.fulfill({ json: saved }));
    if (origin !== 'calendar') {
      await page.getByTestId('calendar-summary-action').click();
      await button(page, '1 · ' + pl.day.waiting).click();
      await button(page, fill(pl.waitlist.bookFor, { name: client.name })).click();
      await button(page, '13:00').click();
      await expect(page.getByLabel(n.name, { exact: true })).toHaveValue(client.name);
    } else {
      await column(page, last.id)
        .getByTestId('free-12:30')
        .click({ position: { x: 20, y: 36 } });
      await button(page, pl.touch.visit).click();
      await expect(chosenTime(page, n, '13:00')).toBeVisible();
      await openNewClient(page, n, client.name);
      await page.getByLabel(n.phone, { exact: true }).fill('600 500 400');
      await openDetails(page, n);
      await page.getByLabel(n.email, { exact: true }).fill(client.email);
    }
    const save = button(page, new RegExp('^' + n.save));
    if (origin === 'stale waitlist') {
      await page.route(base + '/waitlist?*', (r) =>
        r.fulfill({ json: { from: date, items: [entry, { ...entry, status: 'booked' }] } }),
      );
      await save.click();
      await expect(page.getByRole('alert')).toHaveText(waitlistChanged.pl);
      expect(writes).toEqual([]);
      return;
    }
    await save.click();
    await button(page, pl.visit.back).click();
    expect(writes).toMatchObject([
      { serviceId: service.id, staffId: last.id, start: saved.start, customer: client },
    ]);
    await expect(page.getByTestId(/^calendar-visit-/)).toHaveCount(61);
    await expect(column(page, last.id).getByTestId('calendar-visit-v60')).toContainText(
      client.name,
    );
  });
}
