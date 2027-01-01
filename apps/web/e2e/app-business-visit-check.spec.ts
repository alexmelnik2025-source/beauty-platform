import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openDetails, openNewClient } from './new-visit';
import { settleName } from './visit-checkout';
import { usedRow } from './sale-sheet';

const appUrl = useAuditPreview();
const date = '2026-12-15';
const customer = { id: 'ewa', name: 'Ewa Konstancja Kowalska-Nowakowska' };
const staff = { id: 'staff', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie i modelowanie bardzo długich włosów z pielęgnacją',
  active: true,
  durationMinutes: 30,
  priceGrosze: 12345,
  staffIds: [staff.id],
  sortOrder: 0,
};
const product = {
  id: 'mask',
  name: 'Maska do włosów',
  active: true,
  stockQuantity: null,
  barcode: null,
  priceGrosze: 2500,
};
const path = auditBase + '/appointments/visit';

async function openDay(page: Page, role: 'staff' | 'owner', status?: 'confirmed' | 'completed') {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, role);
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    staff,
    service,
    customer,
    status,
    durationMinutes: 30,
    priceGrosze: service.priceGrosze,
    paidAt: null,
    tipGrosze: 0,
    discountGrosze: 0,
  };
  const location = { id: 'loc', name: 'Studio ST', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: {
      from: date,
      location,
      staff: [],
      appointments: status ? [visit] : [],
    },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/staff']: [{ ...staff, userId: role === 'staff' ? 'user' : null }],
    [auditBase + '/services']: [service],
    [auditBase + '/availability']: {
      timezone: location.timezone,
      durationMinutes: 30,
      slots: [{ date, time: '15:00', start: date + 'T14:00:00Z', staffIds: [staff.id] }],
    },
    [auditBase + '/products']: { products: [product], sold30Days: [] },
    [path]: visit,
    [path + '/photos']: { items: [] },
    [path + '/products']: { sales: [], totalGrosze: 0, usedProductIds: [product.id] },
    [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
    [path + '/coupons']: { tier: null, applied: [], available: [] },
    [path + '/gift-voucher-payments']: { payments: [], totalGrosze: 0 },
  };
  await page.route('**' + auditBase + '/**', (route) => {
    const key = new URL(route.request().url()).pathname;
    return route.request().method() === 'GET' && key in reads
      ? route.fulfill({ json: reads[key] })
      : route.fallback();
  });
  await page.goto(appUrl());
}

async function checkLayout(heading: Locator, action: Locator) {
  const page = heading.page();
  await expect(action).toBeInViewport({ ratio: 1 });
  const before = (await action.boundingBox())!;
  expect(before.y).toBeGreaterThan(page.viewportSize()!.height * 0.75);
  const screen = page.locator('#root');
  await expect(screen).not.toContainText(/undefined|NaN/);
  await expectAuditTextFits(screen);
  for (const button of await screen.getByRole('button').all()) {
    await expect(button).toHaveAccessibleName(/\S/);
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height), await button.innerText()).toBeGreaterThanOrEqual(44);
  }
  const bottom = await heading.evaluate((title) => {
    for (let el = title.parentElement; el; el = el.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
      el.scrollTop = el.scrollHeight;
      if (el.scrollTop === 0) throw new Error('Expected scrollable visit content');
      return Math.max(
        el.getBoundingClientRect().bottom,
        el.firstElementChild!.getBoundingClientRect().bottom,
      );
    }
    throw new Error('Missing scroll container');
  });
  expect(bottom).toBeLessThanOrEqual(before.y);
  expect(await action.boundingBox()).toEqual(before);
}

for (const locale of ['pl', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const n = t.newVisit;
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      for (const role of ['owner', 'staff'] as const) {
        for (const status of ['confirmed', 'completed'] as const) {
          test(role + ' ' + status + ' visit', async ({ page }) => {
            await openDay(page, role, status);
            await page.getByRole('button', { name: /Ewa Konstancja.*Strzyżenie/ }).click();
            const heading = page.getByRole('heading', { name: '12:00–12:30' });
            await enlargeText(heading, width);
            await expect(page.getByText(customer.name, { exact: true })).toBeVisible();
            await expect(page.getByText(service.name)).toBeVisible();
            const used = page.getByTestId('visit-used-products');
            await expect(
              used.getByText(usedProductsWords[locale].title, { exact: true }),
            ).toBeVisible();
            await expect(usedRow(page, locale).with(product.name)).toBeVisible();
            const action = page.getByRole('button', { name: settleName(locale) });
            // The short card fits a tall phone: a lower one still scrolls under the button.
            await page.setViewportSize({ width, height: 568 });
            await checkLayout(heading, action);
            await used.scrollIntoViewIfNeeded();
            await expect(used).toBeInViewport({ ratio: 1 });
          });
        }
        test(role + ' new visit', async ({ page }) => {
          await openDay(page, role);
          const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
          await button(t.day.actions).click();
          await button(n.title).click();
          const heading = page.getByRole('heading', { name: n.title });
          await enlargeText(heading, width);
          await button(/^Strzyżenie/).click();
          const save = button(
            n.save +
              ' · ' +
              new Intl.NumberFormat('pl', { style: 'currency', currency: 'PLN' }).format(123.45),
          );
          await expect(button('15:00')).toBeVisible();
          await expect(save).toBeInViewport({ ratio: 1 });
          await save.click();
          const time = page.getByRole('group', { name: n.time, exact: true });
          await expect(time).toHaveAccessibleDescription('! ' + n.pickTime);
          await expectAuditTextFits(time.getByRole('alert'));
          await button('15:00').click();
          await save.click();
          const name = page.getByRole('textbox', { name: n.name, exact: true });
          await expect(
            role === 'staff' ? name : page.getByRole('textbox', { name: n.search, exact: true }),
          ).toHaveAccessibleDescription('! ' + n.pickClient);
          await expectAuditTextFits(page.getByRole('alert').filter({ hasText: n.pickClient }));
          if (role === 'staff') await name.fill(customer.name);
          else await openNewClient(page, n, customer.name);
          await save.click();
          await expect(
            page.getByRole('textbox', { name: n.phone, exact: true }),
          ).toHaveAccessibleDescription('! ' + n.badPhone);
          await openDetails(page, n);
          // The short form fits a whole phone: with the keyboard open it still has to scroll.
          await page.setViewportSize({ width, height: 500 });
          await checkLayout(heading, save);
          await expect(page.getByRole('textbox', { name: n.note })).toBeInViewport({ ratio: 1 });
        });
      }
    });
  }
}
