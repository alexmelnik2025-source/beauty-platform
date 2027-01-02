import { expect, test, type Page } from '@playwright/test';
import type { Locale } from '../../mobile-business/src/api';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openShopSettings } from './shop-screens';
import { visitCheckout } from './visit-checkout';

/**
 * The main screens of the salon app in the languages added for the EU, on the narrowest phone.
 * LANG_SHOTS=<folder> saves the screenshots shown to the owner.
 */
const url = useAuditPreview();
const shots = process.env.LANG_SHOTS;
const width = 320;
const languages = {
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} satisfies Partial<Record<Locale, string>>;
const date = '2026-12-15';

// The names come from the salon, so they hold no Polish letters: every one found is ours.
const staff = {
  id: 'staff',
  displayName: 'Anna',
  active: true,
  serviceIds: ['cut'],
  sortOrder: 0,
  languages: ['pl'],
  specialties: [],
};
const visit = {
  id: 'visit',
  version: 1,
  date,
  time: '12:00',
  start: date + 'T11:00:00Z',
  end: date + 'T11:30:00Z',
  status: 'confirmed',
  staff,
  service: { id: 'cut', name: 'Cut' },
  customer: { id: 'ewa', name: 'Ewa K' },
  durationMinutes: 30,
  priceGrosze: 1234500,
  paidAt: null,
  tipGrosze: 0,
  discountGrosze: 0,
};
const report = {
  scope: 'location',
  location: { currency: 'PLN' },
  totals: {
    visits: 3,
    paid: 2,
    revenueGrosze: 1234500,
    averageTicketGrosze: 617250,
    completed: 2,
    upcoming: 1,
    noShow: 1,
    cancelledByClient: 1,
    cancelledBySalon: 1,
    clients: 2,
    newClients: 1,
    online: 1,
  },
  services: [],
  categories: [],
  staff: [],
  weekdays: [],
  days: [],
  series: [],
  payouts: [],
  ownerEarningsGrosze: 1234500,
  servicesRanking: { best: [], worst: [], unsold: [] },
  payments: [
    { method: 'cash', paid: 1, revenueGrosze: 234500 },
    { method: 'card', paid: 1, revenueGrosze: 1000000 },
  ],
  busyHours: [],
  topClients: [],
  unbookedServices: [],
  tips: { totalGrosze: 0, staff: [] },
  products: { totalGrosze: 0, quantity: 0, items: [], suppliers: [] },
  writeOffs: { quantity: 0, valueGrosze: 0, items: [] },
  deliveries: { quantity: 0 },
  stocktakes: { missingQuantity: 0, extraQuantity: 0 },
  idleProducts: { items: [] },
  giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
  discounts: { totalGrosze: 0 },
  tillCloses: { days: [] },
  leadTime: { visits: 0 },
  cancelNotice: { cancelled: 0 },
  channels: { online: 0 },
  occupancy: { staff: [] },
  rebooking: { clients: 0 },
  newcomers: { clients: 0 },
  returnInterval: { intervals: 0 },
  marketing: { clients: 0 },
};

async function openSalon(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  const at = auditBase + '/appointments/visit';
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: {
      from: date,
      to: date,
      location: { id: 'loc', name: 'Studio DR', timezone: 'Europe/Warsaw', currency: 'PLN' },
      staff: [],
      timeOff: [],
      blocks: [],
      appointments: [visit],
    },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/staff']: [staff],
    [auditBase + '/services']: [
      {
        ...visit.service,
        active: true,
        durationMinutes: 30,
        priceGrosze: 5000,
        staffIds: ['staff'],
      },
    ],
    [auditBase + '/products']: {
      products: [
        {
          id: 'mask',
          name: 'Mask',
          active: true,
          stockQuantity: 2,
          priceGrosze: 2500,
          supplier: null,
          barcode: null,
          inSalonShop: true,
          inMarketplace: false,
          catalogProductId: null,
        },
      ],
      reserved: [],
      sold30Days: [],
    },
    [auditBase + '/reports']: report,
    [auditBase + '/reports/commissions']: { staff: [] },
    [auditBase + '/staff/staff/working-hours']: {
      timezone: 'Europe/Warsaw',
      overrides: [],
      weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
    },
    '/v1/organizations/org/members': [],
    '/v1/organizations/org/invitations': [],
    [at]: visit,
    [at + '/photos']: { items: [] },
    [at + '/products']: { sales: [], totalGrosze: 0 },
    [at + '/reservations']: { reservations: [], toHandGrosze: 0 },
    [at + '/coupons']: { tier: null, applied: [], available: [] },
    [at + '/gift-voucher-payments']: { payments: [], totalGrosze: 0 },
    '/v1/organizations/org/customers': [
      { id: 'ewa', name: 'Ewa K', version: 1, tags: [], visits: 4 },
    ],
  };
  // The map of the salon's address is an outside picture.
  await page.route(/openstreetmap/, (route) => route.abort());
  await page.route('**/v1/organizations/**', (route) => {
    const asked = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !(asked.pathname in reads)) return route.fallback();
    const json = reads[asked.pathname];
    return route.fulfill({
      json: json === report ? { ...report, ...Object.fromEntries(asked.searchParams) } : json,
    });
  });
  await page.goto(url());
}

const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : [];

/** Polish sentences that the language does not share ("SMS", "Salon" and the like are the same). */
function polishOnly(locale: Locale) {
  const own = new Set(strings(DICTIONARIES[locale]));
  return strings(DICTIONARIES.pl).filter(
    (text) => /\p{L}{3}/u.test(text) && !text.includes('{') && !own.has(text),
  );
}

async function expectTranslated(page: Page, locale: Locale, name: string) {
  const found = await page.evaluate(() => {
    const clean = (text: string) => text.replace(/\u200b/g, '').trim();
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true });
    const texts: string[] = [];
    const clipped: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = clean(node.textContent ?? '');
      const parent = node.parentElement!;
      if (!text || parent.closest('script,style,noscript') || !shown(parent)) continue;
      // A language is called by its own name in the list of languages.
      if (!parent.closest('[lang]:not(html)')) texts.push(text);
      const button = parent.closest('[role=button],[role=tab],[role=switch],[role=radio]');
      if (!button) continue;
      range.selectNodeContents(node);
      const words = [...range.getClientRects()];
      for (let box: Element | null = parent; box; box = box.parentElement) {
        const style = getComputedStyle(box);
        // A strip that the finger scrolls sideways shows the rest of its buttons this way.
        if (/auto|scroll/.test(style.overflowX)) break;
        const { left, right, top, bottom } = box.getBoundingClientRect();
        const cuts = box === button || style.overflowX !== 'visible' || box === document.body;
        if (
          cuts &&
          words.some(
            (line) =>
              line.left < left - 1 ||
              line.right > right + 1 ||
              // What is above or below is a scroll away; only the button itself cuts its words.
              (box === button && (line.top < top - 2 || line.bottom > bottom + 2)),
          )
        ) {
          clipped.push(text);
          break;
        }
      }
    }
    for (const el of document.querySelectorAll('[aria-label],[placeholder],[aria-description]'))
      if (shown(el) && !el.closest('[lang]:not(html)'))
        for (const key of ['aria-label', 'placeholder', 'aria-description'])
          if (el.getAttribute(key)) texts.push(clean(el.getAttribute(key)!));
    // A hint inside a field does not wrap: the end of a long one is lost.
    const pen = document.createElement('canvas').getContext('2d')!;
    for (const field of document.querySelectorAll<HTMLInputElement>('input[placeholder]')) {
      if (!shown(field)) continue;
      const style = getComputedStyle(field);
      pen.font = style.font;
      const room =
        field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (pen.measureText(field.placeholder).width > room + 1) clipped.push(field.placeholder);
    }
    return { texts, clipped, width: document.documentElement.scrollWidth };
  });
  const polish = new Set(polishOnly(locale));
  // Croatian has its own ć.
  const letters = locale === 'hr' ? /[łńśźżŁŃŚŹŻ]/ : /[łńśźćżŁŃŚŹĆŻ]/;
  const left = found.texts.filter(
    (text) => polish.has(text) || letters.test(text.replace(/zł/g, '')),
  );
  expect.soft(left, name + ': left in Polish').toEqual([]);
  expect.soft(found.texts.join('\n'), name).not.toMatch(/undefined|NaN|\{\w+\}/);
  expect.soft(found.texts, name + ': not loaded').not.toContain(DICTIONARIES[locale].error.generic);
  expect.soft(found.clipped, name + ': cut buttons or hints').toEqual([]);
  expect.soft(found.width, name + ': width').toBeLessThanOrEqual(width);
  if (shots && ['de', 'lt'].includes(locale))
    await page.screenshot({ path: `${shots}/lang-salon-${locale}-${name}.png` });
}

for (const [locale, phone] of Object.entries(languages) as [keyof typeof languages, string][]) {
  const t = DICTIONARIES[locale];
  test.describe(locale, () => {
    test.use({
      locale: phone,
      viewport: { width, height: 720 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const button = (page: Page, name: string) =>
      page.getByRole('button', { name, exact: true }).filter({ visible: true });
    const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
    const settled = (page: Page) => expect(page.getByRole('progressbar')).toHaveCount(0);

    test('a new phone opens the app in its language and the list names every language', async ({
      page,
    }) => {
      await page.goto(url());
      await expect(page.getByRole('heading', { name: t.signIn.title })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expectTranslated(page, locale, 'sign-in');
      await button(page, `${t.language}: ${LANGUAGE_NAMES[locale]}`).click();
      for (const name of Object.values(LANGUAGE_NAMES)) {
        const option = page.getByRole('button', { name: '· ' + name });
        await option.scrollIntoViewIfNeeded();
        await expect(option).toBeInViewport({ ratio: 1 });
      }
      await expectTranslated(page, locale, 'languages');
    });

    test('calendar, a visit and its payment', async ({ page }) => {
      await openSalon(page);
      const card = page.getByRole('button', { name: /Ewa K/ }).first();
      await expect(card).toBeVisible();
      await expectTranslated(page, locale, 'calendar');
      await card.click();
      const checkout = visitCheckout(page, locale);
      await expect(checkout.open).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'visit');
      await checkout.open.click();
      await expect(checkout.method('cash')).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'payment');
      await checkout.method('cash').click();
      await expect(checkout.pay).toBeVisible();
      await expectTranslated(page, locale, 'payment-cash');
    });

    test('shop, its settings and clients', async ({ page }) => {
      await openSalon(page);
      await tab(page, t.shop.open).click();
      await expect(page.getByText('Mask', { exact: true }).first()).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'shop');
      await openShopSettings(page);
      await expect(button(page, simpleShopWords[locale].stock)).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'shop-settings');
      await tab(page, t.clients.open).click();
      await expect(page.getByText('Ewa K', { exact: true }).first()).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'clients');
    });

    test('menu, reports, team and settings', async ({ page }) => {
      await openSalon(page);
      const more = tab(page, t.navigation.more);
      const menu = async () => {
        await page.goto(url());
        await more.click();
      };
      await more.click();
      await expect(button(page, t.reports.open)).toBeVisible();
      await expectTranslated(page, locale, 'menu');
      await button(page, t.reports.open).click();
      await expect(page.getByTestId('report-summary')).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'reports');
      await menu();
      await button(page, t.businessMenu.teamAndHours).click();
      await expect(page.getByText('Anna', { exact: true }).first()).toBeVisible();
      await settled(page);
      await expectTranslated(page, locale, 'team');
      await menu();
      await button(page, t.navigation.settings).click();
      await settled(page);
      await expectTranslated(page, locale, 'settings');
    });
  });
}
