import { expect, test } from '@playwright/test';
import type { AppointmentDetail, Calendar, StaffList } from '../../mobile-business/src/api';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';

const preview = useAuditPreview();
const today = '2026-12-07';
const createdAt = today + 'T06:00:00Z';
const staff: StaffList = Array.from({ length: 15 }, (_, i) => ({
  id: 's' + i,
  displayName: 'Anna ' + i,
  handle: 'anna-' + i,
  skills: [],
  locationId: 'loc',
  userId: null,
  bio: null,
  languages: ['pl'],
  specialties: [],
  customSpecialty: null,
  active: true,
  sortOrder: i,
  version: 1,
  serviceIds: ['cut'],
  photoUrl: null,
  createdAt,
  updatedAt: createdAt,
}));
// The calendar only receives customers and reserved products for the selected day.
const customers = Array.from({ length: 500 }, (_, i) => ({
  id: 'c' + i,
  name: 'Ewa ' + i,
  phone: null,
  email: null,
  birthdayToday: false,
}));
const products = Array.from({ length: 300 }, (_, i) => ({ productId: 'p' + i, name: 'Gel ' + i }));
function schedule(date: string): Calendar {
  const offset = Number(date.slice(-2)) * 60;
  return {
    from: date,
    to: date,
    location: {
      id: 'loc',
      name: 'I046',
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      slotStepMinutes: 15,
    },
    staff: staff.map(({ id, displayName }) => ({
      id,
      displayName,
      days: [{ date, intervals: [{ start: '09:00', end: '18:00' }] }],
    })),
    blocks: [],
    timeOff: [],
    appointments: Array.from({ length: 60 }, (_, i) => {
      const { id, displayName } = staff[i % 15]!;
      const hour = 10 + Math.floor(i / 15) * 2;
      const time = hour + ':00';
      const end = date + 'T' + hour + ':30:00+01:00';
      return {
        id: date + '-' + i,
        locationId: 'loc',
        date,
        time,
        start: date + 'T' + time + ':00+01:00',
        end,
        blockedUntil: end,
        staff: { id, displayName },
        customer: customers[(offset + i) % customers.length]!,
        service: { id: 'cut', name: 'Cut' },
        reservedProducts: [
          {
            id: 'r' + i,
            ...products[(offset + i) % products.length]!,
            quantity: 1,
            afterVisitPickup: false,
          },
        ],
        source: 'manual',
        status: 'confirmed',
        priceGrosze: 8000,
        discountGrosze: 0,
        coupons: [],
        tierDiscount: null,
        staffChosenByClient: false,
        firstVisit: false,
        durationMinutes: 30,
        bufferMinutes: 0,
        note: null,
        wishes: { mood: null, drink: null, note: null },
        holdExpiresAt: null,
        awaitingApproval: false,
        cancelledAt: null,
        cancelledBy: null,
        cancelReason: null,
        paidAt: null,
        paymentMethod: null,
        tipGrosze: 0,
        version: 1,
        createdAt,
      };
    }),
  };
}

test.use({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });
test('large calendar reuses time formatters on open, next day and drag', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(createdAt));
  await page.addInitScript(() => {
    let count = 0;
    Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
      construct(target, args) {
        if (args[1]?.timeZone === 'Europe/Warsaw' && args[1].hourCycle === 'h23') count++;
        return Reflect.construct(target, args);
      },
    });
    Object.defineProperty(window, 'i046Formats', { get: () => count });
  });
  const next = '2026-12-08';
  const tomorrow = schedule(next);
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route('**' + auditBase + '/calendar?**', (r) => {
    const date = new URL(r.request().url()).searchParams.get('from')!;
    return r.fulfill({ json: date === next ? tomorrow : schedule(date) });
  });
  const visit = tomorrow.appointments[0]!;
  const moves: string[] = [];
  await page.route('**' + auditBase + '/appointments/' + visit.id + '/reschedule', (r) => {
    const { start } = r.request().postDataJSON();
    moves.push(start);
    const end = next + 'T11:00:00+01:00';
    Object.assign(visit, { start, end, blockedUntil: end, time: '10:30', version: 2 });
    return r.fulfill({ json: { ...visit, history: [] } satisfies AppointmentDetail });
  });
  const input = await page.context().newCDPSession(page);
  const card = (date: string) => page.getByTestId('calendar-visit-' + date + '-0');
  const formats = () => page.evaluate(() => Reflect.get(window, 'i046Formats') as number);
  await input.send('Performance.enable', { timeDomain: 'threadTicks' });
  const scriptMs = async () =>
    1000 *
    (await input.send('Performance.getMetrics')).metrics.find((m) => m.name === 'ScriptDuration')!
      .value;
  const start = await scriptMs();
  await page.goto(preview());
  const label = page.getByText('Anna 0', { exact: true }).first();
  const fontSize = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await fontSize()).toBeCloseTo(normal * 2, 1);
  await expect(card(today)).toContainText('10:00–10:30');
  const opened = await scriptMs();
  const first = await formats();
  await stepCalendarDay(page, 1);
  const source = card(next);
  await expect(source).toContainText('10:00–10:30');
  const flipped = await scriptMs();
  const second = await formats();
  await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(15);
  // Away from the edges, where a lifted card scrolls the day (N28).
  await source.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await source.boundingBox())!;
  const point = { x: box.x + 30, y: box.y + 9 };
  await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const lifted = page.getByTestId('calendar-lifted');
  await expect(lifted).toContainText('10:00–10:30');
  const drag = await scriptMs();
  await input.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ ...point, y: point.y + 36 }],
  });
  await expect(lifted).toContainText('10:30–11:00');
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(lifted).toHaveCount(0);
  await expect(source).toContainText('10:30–11:00');
  await expect(source).toHaveCSS('pointer-events', 'auto');
  expect(moves).toEqual([next + 'T10:30:00+01:00']);
  const counts = [first, second - first, (await formats()) - second];
  test.info().annotations.push({ type: 'formatters', description: counts.join(' / ') });
  const saved = await scriptMs();
  test.info().annotations.push({
    type: 'JS ms: open / next day / drag through refresh',
    description: [opened - start, flipped - opened, saved - drag].map(Math.round).join(' / '),
  });
  // Count work, not wall time: even one new formatter per visit is too many.
  expect(Math.max(...counts), JSON.stringify(counts)).toBeLessThan(60);
});
