import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

const n = pl.newVisit;
const date = '2027-01-15';
const start = date + 'T09:00:00Z';
const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => prefix + (i + 1));
const staffIds = ids('staff-', 20);
const serviceIds = ids('service-', 150);
const services = serviceIds.map((id, i) => ({
  id,
  name: 'Usługa ' + (i + 1),
  active: true,
  categoryId: 'cat-' + Math.floor(i / 10),
  staffIds,
  durationMinutes: 30,
  priceGrosze: 9000,
  sortOrder: i,
}));
const staff = staffIds.map((id, i) => ({
  id,
  displayName: 'Mistrz ' + (i + 1),
  active: true,
  serviceIds,
  sortOrder: i,
}));
const clients = ids('customer-', 2000).map((id, i) => ({
  id,
  name: 'Klient ' + (i + 1),
  phone: null,
  email: null,
}));

// Count the first committed rows, then time through the following paint opportunity.
function measureChoices(trigger: Locator, prefix: string) {
  return trigger.evaluate(
    (el: HTMLElement, label) =>
      new Promise<{ rows: number; ms: number }>((resolve) => {
        const observer = new MutationObserver(() => {
          const rows = document.querySelectorAll(`[role="button"][aria-label^="${label} "]`).length;
          if (!rows) return;
          observer.disconnect();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve({ rows, ms: performance.now() - before })),
          );
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const before = performance.now();
        el.click();
      }),
    prefix,
  );
}

async function scrollToLast(page: Page, row: Locator) {
  await page.mouse.move(150, 450);
  await expect(async () => {
    await page.mouse.wheel(0, 2100);
    await expect(row).toBeAttached({ timeout: 250 });
    await row.scrollIntoViewIfNeeded({ timeout: 1000 });
  }).toPass({ intervals: [100], timeout: 20000 });
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('large salon books a late catalogue entry once with the latest customer search', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(date + 'T08:00:00Z'));
  await installAuditSession(page, 'owner');
  const base = '**' + auditBase;
  await page.route(base + '/services', (r) => r.fulfill({ json: services }));
  await page.route(base + '/staff', (r) => r.fulfill({ json: staff }));
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        durationMinutes: 30,
        slots: [{ date, time: '10:00', start, staffIds: ['staff-20'] }],
      },
    }),
  );
  const searches: string[] = [];
  let release!: (r: Route) => void;
  const older = new Promise<Route>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/organizations/org/customers?*', (r) => {
    const params = new URL(r.request().url()).searchParams;
    const search = params.get('search')!;
    searches.push(search);
    expect(params.get('limit')).toBe('20');
    if (search === 'Kli') return release(r);
    return r.fulfill({ json: clients.filter((c) => c.name.includes(search)).slice(0, 20) });
  });
  const writes: unknown[] = [];
  await page.route(base + '/appointments', (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: { id: 'saved', date } });
  });
  await page.goto(app.url);
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  await button(pl.day.actions).click();
  const opening = await measureChoices(button(n.title), 'Usługa');
  const lastService = button(/^Usługa 150 ·/);
  await scrollToLast(page, lastService);
  const team = await measureChoices(lastService, 'Mistrz');
  await test.info().attach('new-visit-metrics', {
    body: JSON.stringify({ opening, team }),
    contentType: 'application/json',
  });
  expect(opening.rows).toBeLessThan(services.length);
  expect(team.rows).toBeLessThan(staff.length);
  await scrollToLast(page, button('Mistrz 20'));
  await button('Mistrz 20').click();
  await button('10:00').click();
  const search = page.getByRole('textbox', { name: n.search });
  await search.pressSequentially('Kli');
  const pending = await older;
  await search.pressSequentially('ent 2000');
  await expect(button('Klient 2000')).toBeVisible();
  const received = page.waitForEvent(
    'requestfinished',
    (req) => req.url() === pending.request().url(),
  );
  await pending.fulfill({ json: clients.slice(0, 20) });
  await received;
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await expect(button('Klient 1')).toHaveCount(0);
  await button('Klient 2000').click();
  await expect.poll(() => searches).toEqual(['Kli', 'Klient 2000']);
  await button(n.save + ' · 90 zł').evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(button(n.save + ' · 90 zł')).toHaveCount(0);
  expect(writes).toEqual([
    { serviceId: 'service-150', staffId: 'staff-20', start, customerId: 'customer-2000' },
  ]);
});
