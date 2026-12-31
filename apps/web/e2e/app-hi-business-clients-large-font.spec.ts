import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import {
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
  openAuditSalon,
} from './audit-business';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});
async function tap(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  await control.tap();
}
test('clients, filters, contacts and bonuses at 200%', async ({ page }) => {
  const t = DICTIONARIES.pl,
    c = t.clients,
    k = t.clientCard;
  const tag = 'StałaKlientkaSalonu';
  const client = {
    id: 'hi',
    name: 'Wanda Wiśniewska',
    phone: '+48600100200',
    email: 'wanda@example.org',
    tags: [tag],
  };
  await installAuditSession(page, 'owner', { frontDesk: true });
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/organizations/org' + path, (r) => r.fulfill({ json }));
  await reply('/locations/loc', { onlineBookingEnabled: true, slug: 'studio-dr' });
  await reply('/customers?*', [client]);
  await reply('/customers/tags', { tags: [{ tag, clients: 1 }] });
  await reply('/customers/hi', {
    ...client,
    version: 1,
    locale: 'pl',
    visits: [],
    summary: { lastVisitAt: null },
    products: { purchases: [], totals: [] },
    note: null,
    marketingConsent: null,
  });
  await reply('/loyalty/accounts/hi', {
    customer: { id: 'hi' },
    balance: 100,
    lifetimeEarned: 200,
    coupons: [],
    transactions: [],
  });
  await reply('/loyalty/program', { enabled: true });
  await page.route('**/v1/public/locations/studio-dr', (r) =>
    r.fulfill({
      json: {
        timezone: 'Europe/Warsaw',
        openingHours: [],
        todayHours: { date: '2026-12-15', intervals: [{ start: '09:00', end: '17:00' }] },
      },
    }),
  );
  await openAuditSalon(page, url());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = page.getByRole('tab', { name: c.open, exact: true });
  const size = () =>
    tab.getByText(c.open).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await tap(tab);
  const normalRow = button(c.card + ': ' + client.name);
  const name = normalRow.getByText(client.name, { exact: true });
  const left = () => name.evaluate((el) => el.getBoundingClientRect().left);
  const normalLeft = await left();
  await tap(page.getByRole('tab', { name: t.navigation.calendar, exact: true }));
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await page.getByTestId('calendar-summary-action').click();
  await tap(button(t.navigation.more + ': ' + t.clientsNow.label));
  await expectAuditTextFits(page.getByTestId('clients-now'));
  await page.getByTestId('day-summary-back').click();
  await tap(tab);
  await tap(button(c.filters + ' (0)'));
  const chip = page.getByRole('radio', { name: tag + ' · 1' });
  await tap(chip);
  await expect(chip).toBeChecked();
  await tap(button(c.showResults + ' (1)'));
  const row = button(c.card + ': ' + client.name);
  await expect.poll(left).toBeLessThan(normalLeft);
  await expect
    .poll(() =>
      row.getByText(client.phone, { exact: false }).evaluate((el, length) => {
        const range = document.createRange();
        range.setStart(el.firstChild!, 0);
        range.setEnd(el.firstChild!, length);
        return range.getClientRects().length;
      }, client.phone.length),
    )
    .toBe(1);
  await tap(row);
  await expectAuditTextFits(page.getByRole('heading', { name: client.name }));
  await tap(button(k.edit));
  await expectAuditTextFits(page.getByText(k.email, { exact: true }));
  await tap(button(LANGUAGE_NAMES.uk));
  await tap(button(k.cancel));
  await tap(button(t.navigation.more));
  await tap(button(c.bonus.adjustOpen));
  await page.getByLabel(c.bonus.adjustPoints, { exact: true }).fill('10');
  await expectAuditTextFits(page.getByTestId('bonus-adjust'));
  await tap(button(c.bonus.cancel));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
