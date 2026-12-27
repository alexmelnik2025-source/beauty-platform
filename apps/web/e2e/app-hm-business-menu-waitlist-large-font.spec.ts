import { pl as t } from '../../mobile-business/src/locales/pl';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
const preview = useAuditPreview();
const path = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const date = '2026-12-08';
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
});
async function openMenu(page: Page) {
  await page.goto(preview());
  const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
  await enlarge(page, more.getByText(t.navigation.more));
  await more.click();
}

async function enlarge(page: Page, sample: Locator) {
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(320);
}
async function target(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}
test('drink name and removal at 200%', async ({ page }) => {
  await openMenu(page);
  const s = t.salon;
  await button(page, t.navigation.settings).click();
  await button(page, s.questions).click();
  const toggle = page.getByLabel(s.askDrink, { exact: true });
  await toggle.click();
  const add = button(page, s.addDrink);
  await target(add);
  await add.click();
  const name = 'Cappuccino z mlekiem owsianym';
  const input = page.getByRole('textbox', { name: s.drinkName + ' 1', exact: true });
  await target(input);
  await input.fill(name);
  await expect
    .poll(() =>
      input.evaluate((el) =>
        Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight),
      ),
    )
    .toBeLessThanOrEqual(1);
  await target(button(page, s.photoAdd + ' · ' + name));
  await button(page, s.photoRemove + ' · ' + name).click();
  await expectAuditTextFits(page.getByRole('alert').filter({ hasText: name }));
  await target(button(page, s.photoRemoveYes));
  await button(page, s.photoRemoveYes).click();
  await expect(input).toHaveCount(0);
});

test('waitlist contacts and actions at 200%', async ({ page }) => {
  const w = t.waitlist;
  const name = 'Aleksandra Kowalska Nowak';
  const email = 'aleksandra.kowalska.nowak@example.com';
  await page.route(path + '/waitlist?*', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 'client',
            name,
            email,
            date,
            phone: '+48500100200',
            serviceName: 'Strzyżenie z konsultacją',
            createdAt: date + 'T08:30:00Z',
            status: 'waiting',
          },
        ],
      },
    }),
  );
  await openMenu(page);
  await button(page, w.title).click();
  await target(button(page, email));
  await target(button(page, w.remove + ': ' + name));
  await button(page, w.remove + ': ' + name).click();
  await expectAuditTextFits(page.getByRole('status').filter({ hasText: name }));
  await target(button(page, w.removeYes));
  await button(page, w.removeNo).click();
  await expectAuditTextFits(page.getByLabel(w.title, { exact: true }));
  await button(page, t.shop.back).click();
  await expect(button(page, w.title)).toBeVisible();
});

test('retry and send a rebooking offer at 200%', async ({ page }) => {
  const visit = {
    id: 'hm',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'no_show',
    service: { id: 'cut', name: 'Cut' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa' },
    durationMinutes: 30,
    paidAt: null,
    priceGrosze: 10000,
  };
  await page.route(path + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [{ ...visit.staff, days: [] }],
        appointments: [visit],
      },
    }),
  );
  await page.route(path + '/appointments/hm', (r) => r.fulfill({ json: visit }));
  const methods: string[] = [];
  await page.route(path + '/appointments/hm/rebook-offer', (r) => {
    methods.push(r.request().method());
    if (methods.length === 1) return r.fulfill({ status: 503, json: {} });
    if (r.request().method() === 'GET')
      return r.fulfill({ json: { enabled: true, available: true, sentAt: null } });
    return r.fulfill({ status: 409, json: { error: { code: 'ALREADY_SENT' } } });
  });
  await page.goto(preview());
  await page.getByRole('button', { name: /Ewa.*Cut/ }).click();
  const offer = t.visit.rebookOffer;
  const retry = button(page, t.retry + ' · ' + offer.send);
  await enlarge(page, retry.getByText(t.retry, { exact: true }));
  await target(retry);
  await retry.click();
  const send = button(page, offer.send);
  await target(send);
  await expectAuditTextFits(page.getByText(offer.hint));
  await send.click();
  await expectAuditTextFits(page.getByText(offer.sent));
  await expect(send).toHaveCount(0);
  expect(methods).toEqual(['GET', 'GET', 'POST']);
});
