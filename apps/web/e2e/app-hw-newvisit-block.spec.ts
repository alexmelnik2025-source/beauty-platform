import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';
import { chosenTime, openDetails, openNewClient, openOtherTime } from './new-visit';

const date = '2027-10-30';
const tomorrow = '2027-10-31';
const base = '**' + auditBase;
const n = pl.newVisit;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const staff = { id: 'staff', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  staffIds: [staff.id],
  sortOrder: 0,
  durationMinutes: 90,
  priceGrosze: 9000,
};

function doubleTap(control: Locator) {
  return control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/Los_Angeles',
});
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(date + 'T18:00:00Z'));
  await installAuditSession(page, 'owner');
  await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route('**/v1/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
});

async function openVisit(page: Page) {
  await page.goto(app.url);
  await button(page, pl.day.actions).click();
  await button(page, n.title).click();
  await scaleAuditText(page, page.getByRole('heading', { name: n.title }));
  await button(page, /^Strzyżenie ·/).click();
}

test('an overnight slot is taken, then the owner books the second 02:30 without retyping the client', async ({
  page,
}) => {
  const late = date + 'T21:45:00Z';
  const second = tomorrow + 'T01:30:00Z';
  const posts: unknown[] = [];
  await page.route(base + '/availability?*', (r) => {
    const day = new URL(r.request().url()).searchParams.get('from');
    const slots = (day === tomorrow ? [second] : posts.length ? [] : [late]).map((start) => ({
      date: day,
      time: day === tomorrow ? '02:30' : '23:45',
      start,
      staffIds: [staff.id],
    }));
    return r.fulfill({ json: { timezone: 'Europe/Warsaw', durationMinutes: 90, slots } });
  });
  await page.route(base + '/appointments', (r) => {
    posts.push(r.request().postDataJSON());
    return posts.length === 1
      ? r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } })
      : r.fulfill({ status: 201, json: { id: 'saved', date: tomorrow } });
  });
  await openVisit(page);
  await button(page, '23:45').click();
  await openNewClient(page, n, 'Ewa Nowak');
  await field(page, n.phone).fill('600 500 400');
  await openDetails(page, n);
  await field(page, n.email).fill('ewa@example.com');
  await field(page, n.note).fill('HW');
  const save = button(page, n.save + ' · 90 zł');
  await doubleTap(save);
  const group = page.getByRole('group', { name: n.time, exact: true });
  await expect(group).toHaveAccessibleDescription('! ' + n.problem.taken);
  await expectAuditTextFits(group.getByRole('alert'));
  await expect(button(page, '23:45')).toHaveCount(0);
  await button(page, n.nextDay).click();
  const winter = button(page, '02:30 (GMT+1)');
  await expectAuditTextFits(winter);
  await winter.click();
  await expect(chosenTime(page, n, '02:30 (GMT+1)')).toBeVisible();
  await expect(button(page, '02:30 (GMT+2)')).toHaveCount(0);
  await expect(group).toHaveAttribute('aria-invalid', 'false');
  await expect(field(page, n.phone)).toHaveValue('600 500 400');
  await doubleTap(save);
  await expect(save).toHaveCount(0);
  const body = {
    serviceId: service.id,
    staffId: staff.id,
    customer: {
      name: 'Ewa Nowak',
      phone: '+48600500400',
      email: 'ewa@example.com',
      locale: 'pl',
    },
    note: 'HW',
  };
  expect(posts).toEqual([
    { ...body, start: late },
    { ...body, start: second },
  ]);
});

test('a stale assignment while loading times refreshes the team and offers no invalid slot', async ({
  page,
}) => {
  let loading = 0;
  await page.route(base + '/staff', (route) =>
    route.fulfill({
      json: [loading ? { ...staff, serviceIds: [] } : staff],
    }),
  );
  await page.route(base + '/availability?*', async (r) => {
    loading++;
    await r.fulfill({ status: 400, json: { error: { code: 'STAFF_SERVICE_MISMATCH' } } });
  });
  await openVisit(page);
  await expectAuditTextFits(page.getByText(n.noStaff, { exact: true }));
  await expect(page.getByRole('group', { name: n.time, exact: true })).toHaveCount(0);
  await expect(button(page, n.save + ' · 90 zł')).toHaveCount(0);
  expect(loading).toBe(1);
});

test('a paid walk-in keeps the method and contacts when the specialist stops offering the service', async ({
  page,
}) => {
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({ json: { durationMinutes: 90, slots: [] } }),
  );
  await openVisit(page);
  await openOtherTime(page, n);
  await page.getByRole('checkbox', { name: n.walkIn }).click();
  await field(page, n.startTime).fill('00:05');
  const paid = page.getByRole('checkbox', { name: n.paid });
  await paid.click();
  const card = page.getByRole('radio', { name: pl.visit.paymentMethods.card, exact: true });
  await expectAuditTextFits(card);
  await doubleTap(card);
  await expect(card).toBeChecked();
  await openNewClient(page, n, 'Ewa Nowak');
  await field(page, n.phone).fill('600 500 400');

  const other = { ...staff, id: 'ola', displayName: 'Ola' };
  await page.route(base + '/staff', (r) =>
    r.fulfill({ json: [{ ...staff, serviceIds: [] }, other] }),
  );
  await page.route(base + '/services', (r) =>
    r.fulfill({ json: [{ ...service, staffIds: [other.id] }] }),
  );
  let capture!: (route: Route) => void;
  const pending = new Promise<Route>((resolve) => {
    capture = resolve;
  });
  let writes = 0;
  await page.route(base + '/appointments', (r) => {
    writes++;
    if (writes === 1) return capture(r);
    return r.fulfill({ status: 201, json: { id: 'saved', date } });
  });
  const save = button(page, n.save + ' · 90 zł');
  await doubleTap(save);
  const request = await pending;
  await expect(save).toBeDisabled();
  await expect(card).toBeDisabled();
  await expect(paid).toBeDisabled();
  await expect(field(page, n.phone)).not.toBeEditable();
  await expect(field(page, n.startTime)).not.toBeEditable();
  await expect(button(page, n.yesterday)).toBeDisabled();
  await expect(button(page, n.change + ': ' + n.service)).toBeDisabled();
  const body = request.request().postDataJSON();
  expect(body).toMatchObject({
    staffId: staff.id,
    alreadyHappened: true,
    paid: true,
    paymentMethod: 'card',
    start: '2027-10-29T22:05:00.000Z',
  });
  await request.fulfill({ status: 400, json: { error: { code: 'STAFF_SERVICE_MISMATCH' } } });
  const serviceField = page.getByRole('group', { name: n.service, exact: true });
  await expect(serviceField).toHaveAccessibleDescription('! ' + pl.services.conflict);
  await expectAuditTextFits(serviceField.getByRole('alert'));
  await expect(button(page, staff.displayName)).toHaveCount(0);
  await expect(save).toHaveCount(0);
  await button(page, other.displayName).click();
  await expect(card).toBeChecked();
  await expect(field(page, n.name)).toHaveValue('Ewa Nowak');
  const [retry] = await Promise.all([page.waitForRequest(base + '/appointments'), doubleTap(save)]);
  expect(retry.postDataJSON()).toEqual({ ...body, staffId: other.id });
  await expect(save).toHaveCount(0);
  expect(writes).toBe(2);
});

test('changing the end date clears a block overlap and resubmits the corrected range once', async ({
  page,
}) => {
  const employee = { ...staff, days: [{ date, intervals: [{ start: '09:00', end: '12:00' }] }] };
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
        staff: [employee],
        timeOff: [],
        appointments: [],
        blocks: [],
      },
    }),
  );
  const posts: unknown[] = [];
  await page.route(base + '/time-blocks', (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    posts.push(r.request().postDataJSON());
    return posts.length === 1
      ? r.fulfill({ status: 409, json: { error: { code: 'APPOINTMENTS_IN_THE_WAY' } } })
      : r.fulfill({ status: 201, json: { id: 'block' } });
  });
  await page.goto(app.url);
  await page.getByTestId('free-09:00').click({ position: { x: 10, y: 5 } });
  await button(page, pl.blocks.add).click();
  await scaleAuditText(page, page.getByTestId('block-details').getByText(/▾/));
  await page.getByTestId('block-details').click();
  const end = page.getByRole('group', { name: pl.touch.end, exact: true });
  await button(page, pl.touch.end + ' · ' + pl.schedule.later).click();
  const reason = field(page, pl.touch.optionalReason);
  await reason.fill('Szkolenie');
  const save = button(page, pl.salon.save);
  await doubleTap(save);
  await expectAuditTextFits(page.getByText(pl.blocks.visitsTextUnknown, { exact: true }));
  await button(page, pl.blocks.goBack).click();
  await button(page, pl.touch.end + ' · ' + pl.schedule.earlier).click();
  await expect(end).toHaveAttribute('aria-invalid', 'false');
  await expect(end.getByRole('alert')).toHaveCount(0);
  await expect(reason).toHaveValue('Szkolenie');
  await doubleTap(save);
  await expect(page.getByText(pl.touch.saved, { exact: true })).toBeVisible();
  const block = { staffId: staff.id, start: date + 'T09:00:00+02:00', reason: 'Szkolenie' };
  expect(posts).toEqual([
    { ...block, end: tomorrow + 'T10:00:00+01:00' },
    { ...block, end: date + 'T10:00:00+02:00' },
  ]);
});
