import { expect, test, type Page } from '@playwright/test';
import { dayTitle } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';
import { openDetails, openNewClient } from './new-visit';

const today = '2026-11-26';
const salon = '/v1/organizations/org/locations/salon';
const location = { id: 'salon', name: 'Studio DX', timezone: 'Europe/Warsaw', currency: 'PLN' };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  durationMinutes: 30,
  priceGrosze: 8000,
  sortOrder: 0,
  staffIds: ['anna'],
};
const staff = {
  id: 'anna',
  displayName: 'Anna',
  active: true,
  serviceIds: [service.id],
  sortOrder: 0,
};
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

function slot(index: number) {
  const hour = 10 + Math.floor(index / 12);
  const minutes = String((index % 12) * 5).padStart(2, '0');
  return {
    date: today,
    time: `${hour}:${minutes}`,
    start: `${today}T${String(hour - 1).padStart(2, '0')}:${minutes}:00Z`,
    staffIds: [staff.id],
  };
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, locale: 'pl-PL', isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(today + 'T07:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'test'));
  const replies: Record<string, unknown> = {
    '/v1/auth/refresh': { accessToken: 'test' },
    '/v1/me': { user: { id: 'owner' }, organizations: [{ id: 'org', role: 'owner' }] },
    '/v1/organizations/org/locations': [location],
    '/v1/organizations/org/permissions': { me: { role: 'owner', permissions: {} } },
    [salon + '/calendar']: {
      from: today,
      location,
      staff: [{ ...staff, days: [] }],
      appointments: [],
    },
    [salon + '/time-blocks']: [],
    [salon + '/staff']: [staff],
    [salon + '/services']: [service],
    [salon + '/availability']: {
      durationMinutes: 30,
      slots: Array.from({ length: 72 }, (_, i) => slot(i)),
    },
  };
  await page.route('**/v1/**', (route) => {
    const { pathname } = new URL(route.request().url());
    return pathname in replies
      ? route.fulfill({ json: replies[pathname] })
      : route.fulfill({ status: 404 });
  });
  await page.goto(app.url);
  await expect(button(page, pl.day.actions)).toBeVisible();
  const day = page.getByRole('heading', { name: dayTitle(today, 'pl'), exact: true });
  const size = () => day.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(normal * 1.3, 1);
});

async function openNewVisit(page: Page) {
  await button(page, pl.day.actions).click();
  await button(page, pl.newVisit.title).click();
  await expect(page.getByRole('heading', { name: pl.newVisit.title })).toBeVisible();
}

async function chooseService(page: Page) {
  await button(page, /^Strzyżenie ·/).click();
}

for (const width of [320, 390]) {
  test(`client and validation stay above the save action at ${width}px and 130%`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await openNewVisit(page);
    await chooseService(page);
    const n = pl.newVisit;
    const client = page.getByText(n.search, { exact: true });
    await button(page, '10:00').scrollIntoViewIfNeeded();
    await expect(client).not.toBeInViewport();
    await button(page, '10:00').click();
    await expect(client).toBeInViewport({ ratio: 1 });
    await openDetails(page, n);
    const search = page.getByLabel(n.search, { exact: true });
    const save = button(page, /^Zapisz wizytę/);
    await search.focus();
    // Simulate the reduced viewport of a docked keyboard.
    await page.setViewportSize({ width, height: 400 });
    await expect(search).toBeFocused();
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(search).not.toHaveAttribute('aria-invalid', 'true');
    const error = page.getByText('! ' + n.pickClient, { exact: true });
    await expect(error).toHaveCount(0);
    for (const label of [n.note, n.email]) {
      const input = page.getByLabel(label, { exact: true });
      await input.focus();
      await expect(input).toBeInViewport({ ratio: 1 });
    }
    await expect(error).toHaveCount(0);
    await expect(save).toBeInViewport({ ratio: 1 });
    await save.click();
    await expect(search).toBeFocused();
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.getByLabel(n.email, { exact: true }).focus();
    await save.click();
    await expect(search).toBeFocused();
    await expect(error).toBeInViewport({ ratio: 1 });
    await openNewClient(page, n, 'Anna');
    await expect(error).toHaveCount(0);
    await save.click();
    await expect(page.getByLabel(n.phone, { exact: true })).toBeFocused();
    await expect(page.getByText('! ' + n.badPhone, { exact: true })).toBeInViewport({ ratio: 1 });
  });
}
