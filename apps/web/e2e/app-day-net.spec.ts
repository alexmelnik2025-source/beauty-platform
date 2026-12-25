import { expect, test, type Page } from '@playwright/test';
import type { DayNet, DaySummary, VatSettings } from '../../mobile-business/src/api';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

/**
 * "Чистыми салону" (approved mockup 25.12.2026): the owner's day summary, its details, the single
 * sales and the VAT settings. NET_SHOTS=<folder> saves the screenshots shown to the owner.
 */
const preview = useAuditPreview();
const date = '2026-12-25';
type Line = DayNet['services']['lines'][number];

const service = (time: string, staffName: string, gross: number): Line => {
  const vat = Math.round((gross * 8) / 108);
  const pay = Math.round(gross * 0.4);
  return {
    id: 'service-' + time + staffName,
    name: 'Стрижка',
    quantity: 1,
    time,
    staffName,
    methods: ['cash'],
    grossGrosze: gross,
    vatGrosze: vat,
    withoutVatGrosze: gross - vat,
    commissionPercent: 40,
    commissionGrosze: pay,
    purchaseCostGrosze: null,
    netGrosze: gross - vat - pay,
  };
};
const clay: Line = {
  id: 'clay',
  name: 'Глина для укладки',
  quantity: 1,
  time: '14:20',
  staffName: 'Ilian',
  methods: ['card'],
  grossGrosze: 15000,
  vatGrosze: 2805,
  withoutVatGrosze: 12195,
  commissionPercent: 10,
  commissionGrosze: 1500,
  purchaseCostGrosze: 6000,
  netGrosze: 4695,
};
const day: DayNet = {
  date,
  currency: 'PLN',
  vatConfigured: true,
  vatPayer: true,
  netGrosze: 127450,
  revenueGrosze: 277500,
  payments: [
    { method: 'card', amountGrosze: 190000 },
    { method: 'cash', amountGrosze: 87500 },
  ],
  vatGrosze: 27500,
  commissionGrosze: 92550,
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 30000,
  productsWithoutCost: 0,
  services: {
    grossGrosze: 216000,
    vatPercent: 8,
    vatGrosze: 16000,
    withoutVatGrosze: 200000,
    commissionBase: 'gross',
    commissionPercent: 40,
    commissionGrosze: 86400,
    monthTopUpGrosze: 0,
    purchaseCostGrosze: 0,
    netGrosze: 113600,
    lines: [service('13:00', 'Nazar', 10800), service('12:00', 'Ilian', 10800)],
  },
  products: {
    grossGrosze: 61500,
    vatPercent: 23,
    vatGrosze: 11500,
    withoutVatGrosze: 50000,
    commissionBase: 'gross',
    commissionPercent: 10,
    commissionGrosze: 6150,
    monthTopUpGrosze: 0,
    purchaseCostGrosze: 30000,
    netGrosze: 13850,
    lines: [
      clay,
      {
        ...clay,
        id: 'oil',
        name: 'Масло для бороды',
        time: '11:40',
        staffName: 'Nazar',
        methods: ['card', 'blik'],
        grossGrosze: 46500,
        vatGrosze: 8695,
        withoutVatGrosze: 37805,
        commissionGrosze: 4650,
        purchaseCostGrosze: 24000,
        netGrosze: 9155,
      },
    ],
  },
  tipsGrosze: 4000,
  vouchersSoldGrosze: 0,
  deliveryFeesGrosze: 0,
};
const noVatLine = (line: Line): Line => ({
  ...line,
  vatGrosze: null,
  withoutVatGrosze: null,
  netGrosze: line.netGrosze + line.vatGrosze!,
});
const noVat = (c: DayNet['services']): DayNet['services'] => ({
  ...c,
  vatPercent: null,
  vatGrosze: null,
  withoutVatGrosze: null,
  netGrosze: c.netGrosze + c.vatGrosze!,
  lines: c.lines.map(noVatLine),
});
const withoutVat: DayNet = {
  ...day,
  vatPayer: false,
  vatGrosze: null,
  netGrosze: 154950,
  services: noVat(day.services),
  products: noVat(day.products),
};
const vatUnset: DayNet = { ...withoutVat, vatConfigured: false, vatPayer: null };
const costMissing: DayNet = {
  ...day,
  netGrosze: 133450,
  purchaseCostGrosze: 24000,
  productsWithoutCost: 1,
  products: {
    ...day.products,
    purchaseCostGrosze: 24000,
    netGrosze: 19850,
    lines: [{ ...clay, purchaseCostGrosze: null, netGrosze: 10695 }, day.products.lines[1]!],
  },
};

const person = (id: string, name: string, services: number, products: number, tips: number) => {
  const commissionGrosze = services * 0.4;
  const productCommissionGrosze = products * 0.1;
  return {
    id,
    name,
    services: [{ id: 'cut', name: 'Стрижка', quantity: services / 10800, amountGrosze: services }],
    productsQuantity: 1,
    productsGrosze: products,
    tipsGrosze: tips,
    totalGrosze: services + products,
    commissionPercent: 40,
    commissionGrosze,
    productCommissionPercent: 10,
    productCommissionGrosze,
    payoutGrosze: commissionGrosze + productCommissionGrosze + tips,
  };
};
const summary: DaySummary = {
  date,
  scope: 'location',
  staff: [
    person('ilian', 'Ilian', 108000, 15000, 4000),
    person('nazar', 'Nazar', 108000, 46500, 0),
  ],
  payments: day.payments,
  totalGrosze: 277500,
  ownerShareGrosze: 184950,
};
const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  serviceVatPercent: 8,
  productVatPercent: 23,
  serviceCommissionBase: 'gross',
  productCommissionBase: 'gross',
};

type Role = Parameters<typeof installAuditSession>[1];
async function openDay(page: Page, net: DayNet | number, locale = 'ru', role: Role = 'owner') {
  await page.clock.setFixedTime(new Date(date + 'T18:00:00Z'));
  await installAuditSession(page, role);
  await page.addInitScript(
    (value) => localStorage.setItem('beauty.business.locale', value),
    locale,
  );
  const reads: string[] = [];
  await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
    route.fulfill({ json: summary }),
  );
  await page.route('**' + auditBase + '/reports/day-net?*', (route) => {
    reads.push(new URL(route.request().url()).searchParams.get('date')!);
    return typeof net === 'number'
      ? route.fulfill({ status: net, json: { message: 'none' } })
      : route.fulfill({ json: net });
  });
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  await expect(page.getByTestId('day-money')).toContainText('Ilian');
  return reads;
}

/** Hold the settings in memory, as the server does. */
async function serveSettings(page: Page, first: VatSettings) {
  let current = first;
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/reports/vat-settings', (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      current = { ...current, ...body, configured: true };
    }
    return route.fulfill({ json: current });
  });
  return writes;
}

const shots = process.env.NET_SHOTS;
async function shoot(page: Page, name: string) {
  if (!shots) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${shots}/${name}.png` });
}
/** Texts of a row in order, so a missing or extra row is noticed. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ').replace(/\n+/g, ' | ');

test.describe('Russian, 390 px', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  });

  test('the owner reads the net, the two categories and each sale', async ({ page }) => {
    expect(await openDay(page, day)).toEqual([date]);
    const panel = page.getByTestId('day-money');
    const text = plain(await panel.innerText());
    expect(text).toContain(
      'Чистыми салону | 1 274,50 PLN | Выручка | 2 775,00 PLN | Терминал | 1 900,00 PLN | Наличные | 875,00 PLN | VAT | − 275,00 PLN | Мастерам | − 925,50 PLN | Закупка косметики | − 300,00 PLN | Чистыми салону | 1 274,50 PLN | Услуги | чистыми | 1 136,00 PLN › | Косметика | чистыми | 138,50 PLN › | Чаевые 40,00 PLN: целиком мастерам, в выручку не входят | По мастерам',
    );
    expect(text).not.toContain('Всего за день');
    await shoot(page, '1-itog-dnya');

    await panel.getByRole('button', { name: /^Косметика/ }).click();
    const details = page.getByRole('dialog');
    await expect(details.getByTestId('net-products')).toBeVisible();
    expect(plain(await details.getByTestId('net-services').innerText())).toBe(
      'Услуги | › | Пробито | 2 160,00 PLN | VAT 8% | − 160,00 PLN | Без VAT | 2 000,00 PLN | Мастерам | 40% от полной цены | − 864,00 PLN | Чистыми | 1 136,00 PLN',
    );
    expect(plain(await details.getByTestId('net-products').innerText())).toBe(
      'Косметика | › | Пробито | 615,00 PLN | VAT 23% | − 115,00 PLN | Мастерам | 10% от полной цены | − 61,50 PLN | Закупка | − 300,00 PLN | Чистыми | 138,50 PLN',
    );
    await shoot(page, '2-uslugi-i-kosmetika');

    await details.getByRole('button', { name: 'Косметика' }).click();
    await expect(details).toContainText('14:20 · продал Ilian · терминал');
    expect(plain(await details.getByTestId('net-details').innerText())).toContain(
      'Глина для укладки | 14:20 · продал Ilian · терминал | Пробито | 150,00 PLN | VAT 23% | − 28,05 PLN | Без VAT | 121,95 PLN | Мастеру 10% | − 15,00 PLN | Закупка | − 60,00 PLN | Чистыми | 46,95 PLN',
    );
    await expect(details).toContainText('терминал, BLIK');
    await shoot(page, '3-prodazhi-kosmetika');

    await details.getByRole('button', { name: 'Косметика' }).click();
    await details.getByRole('button', { name: 'Услуги' }).click();
    expect(plain(await details.getByTestId('net-details').innerText())).toContain(
      'Стрижка | 13:00 · Nazar · наличные | Пробито | 108,00 PLN | VAT 8% | − 8,00 PLN | Мастеру 40% | − 43,20 PLN | Чистыми | 56,80 PLN',
    );
    await shoot(page, '3-prodazhi-uslugi');
    await details.getByRole('button', { name: 'Услуги' }).click();
    await details.getByRole('button', { name: 'Итог дня' }).click();
    await expect(details).toHaveCount(0);
    await expect(panel).toBeVisible();
  });

  test('VAT not set: the row leads to the settings, saving updates the day', async ({ page }) => {
    const reads = await openDay(page, vatUnset);
    const writes = await serveSettings(page, { ...settings, configured: false, vatPayer: null });
    const panel = page.getByTestId('day-money');
    await expect(panel).toContainText('пока не вычтен');
    await expect(panel).toContainText(/1\s549,50/);
    await shoot(page, '5-vat-ne-nastroen');
    await panel.getByRole('button', { name: /^VAT/ }).click();
    const screen = page.getByTestId('vat-settings');
    const payer = screen.getByRole('radiogroup', { name: 'Салон платит VAT' });
    await expect(payer.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(screen).toContainText('VAT учтём и в прошлых днях');
    await expect(screen.getByRole('textbox')).toHaveCount(0);
    const save = page.getByRole('button', { name: 'Сохранить', exact: true });
    await expect(save).toHaveCount(0);
    await shoot(page, '5-nastroyka-pervyy-raz');
    await payer.getByRole('radio', { name: 'Да' }).click();
    await expect(screen.getByLabel('VAT на услуги %')).toHaveValue('8');
    const products = screen.getByLabel('VAT на косметику %');
    await expect(products).toHaveValue('23');
    await products.fill('230');
    await save.click();
    await expect(screen.getByRole('alert')).toContainText('Введите число от 0 до 100');
    expect(writes).toEqual([]);
    await products.fill('23');
    await screen
      .getByRole('radiogroup', { name: 'Процент мастера считать от цены: Косметика' })
      .getByRole('radio', { name: 'без VAT' })
      .click();
    await save.click();
    await expect(save).toHaveCount(0);
    await expect(screen).toContainText('Новые настройки действуют с сегодняшнего дня.');
    expect(writes).toEqual([
      {
        vatPayer: true,
        serviceVatPercent: 8,
        productVatPercent: 23,
        serviceCommissionBase: 'gross',
        productCommissionBase: 'net',
      },
    ]);
    const before = reads.length;
    await screen.getByRole('button', { name: 'Итог дня' }).click();
    await expect(panel).toBeVisible();
    await expect.poll(() => reads.length).toBeGreaterThan(before);
  });

  test('a salon without VAT sees no VAT row and no choice of the price', async ({ page }) => {
    await openDay(page, withoutVat);
    await serveSettings(page, { ...settings, vatPayer: false });
    const panel = page.getByTestId('day-money');
    await expect(panel).toContainText('Мастерам');
    await expect(panel).not.toContainText('VAT');
    await shoot(page, '6-ne-platelshchik-vat');
    await panel.getByRole('button', { name: /^Услуги/ }).click();
    const details = page.getByRole('dialog');
    await expect(details).toContainText('40%');
    await expect(details).not.toContainText('VAT');
    await expect(details).not.toContainText('полной цены');
    await shoot(page, '6-ne-platelshchik-vat-podrobno');
    await details.getByRole('button', { name: 'Косметика' }).click();
    await expect(details).toContainText('Мастеру 10%');
    await expect(details).not.toContainText('VAT');
  });

  test('unknown purchase prices, a top-up, vouchers and delivery are written out', async ({
    page,
  }) => {
    await openDay(page, {
      ...costMissing,
      monthTopUpGrosze: 5000,
      netGrosze: costMissing.netGrosze - 5000,
      services: { ...day.services, monthTopUpGrosze: 5000, netGrosze: 108600 },
      vouchersSoldGrosze: 20000,
      deliveryFeesGrosze: 1500,
    });
    const panel = page.getByTestId('day-money');
    await expect(panel).toContainText('не указана для 1 шт.');
    await expect(panel).toContainText('Доплата за месяц');
    await expect(panel).toContainText(/Продано сертификатов на 200,00/);
    await expect(panel).toContainText(/Доставка 15,00/);
    await panel.getByRole('button', { name: /^Услуги/ }).click();
    await expect(page.getByTestId('net-services')).toContainText('Доплата за месяц');
    await expect(page.getByTestId('net-products')).toContainText('не указана для 1 шт.');
  });

  test('a sale without a purchase price says so', async ({ page }) => {
    await openDay(page, costMissing);
    await shoot(page, '7-net-zakupochnoy-ceny');
    await page
      .getByTestId('day-money')
      .getByRole('button', { name: /^Косметика/ })
      .click();
    const details = page.getByRole('dialog');
    await details.getByRole('button', { name: 'Косметика' }).click();
    await expect(details).toContainText('не указана');
    await shoot(page, '7-net-zakupochnoy-ceny-prodazha');
  });

  test('the settings open from the salon settings and lead to the percents', async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.addInitScript(() => localStorage.setItem('beauty.business.locale', 'ru'));
    const writes = await serveSettings(page, settings);
    for (const name of ['members', 'invitations'])
      await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
    await page.goto(preview());
    await page.getByRole('tab', { name: 'Ещё' }).click();
    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    await page.getByRole('button', { name: 'VAT и проценты' }).click();
    const screen = page.getByTestId('vat-settings');
    await expect(screen.getByLabel('VAT на услуги %')).toHaveValue('8');
    await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(0);
    await shoot(page, '4-vat-i-procenty');
    const payer = screen.getByRole('radiogroup', { name: 'Салон платит VAT' });
    await payer.getByRole('radio', { name: 'Нет' }).click();
    await expect(screen.getByRole('textbox')).toHaveCount(0);
    await expect(screen).not.toContainText('Процент мастера считать от цены');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect.poll(() => writes).toEqual([{ vatPayer: false }]);
    await expect(screen.getByRole('status')).toBeVisible();
    await shoot(page, '6-ne-platelshchik-nastroyka');
    await screen.getByRole('button', { name: /^Проценты мастеров/ }).click();
    await expect(screen).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Anna', exact: true })).toBeVisible();
  });
});

test('a manager and an older server keep the earlier day summary', async ({ page }) => {
  expect(await openDay(page, day, 'pl', 'manager')).toEqual([]);
  const panel = page.getByTestId('day-money');
  await expect(panel).toContainText('Zostaje w salonie');
  await expect(panel).not.toContainText('Na czysto');
  await page.unrouteAll();
  expect(await openDay(page, 404, 'pl')).toEqual([date]);
  await expect(panel).toContainText('Zostaje w salonie');
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

for (const locale of ['pl', 'en', 'uk', 'ru']) {
  test.describe('320 px, ' + locale, () => {
    test.use({ viewport: { width: 320, height: 700 }, isMobile: true });
    test('large text fits', async ({ page }) => {
      const big = {
        ...costMissing,
        netGrosze: -12345678,
        revenueGrosze: 123456789,
        monthTopUpGrosze: 5000,
      };
      await openDay(page, big, locale);
      await serveSettings(page, settings);
      const width = () => page.evaluate(() => document.documentElement.scrollWidth);
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const panel = page.getByTestId('day-money');
      await expectAuditTextFits(panel);
      expect(await width()).toBe(320);
      await panel.getByRole('button', { name: /›$/ }).first().click();
      const details = page.getByRole('dialog');
      await expectAuditTextFits(details.getByTestId('net-details'));
      await details.getByTestId('net-products').getByRole('button').click();
      await expect(details).toContainText('14:20');
      await expectAuditTextFits(details.getByTestId('net-details'));
      expect(await width()).toBe(320);
      const back = details.getByRole('button').first();
      await back.click();
      await back.click();
      await panel.getByRole('button', { name: /^VAT/ }).click();
      const screen = page.getByTestId('vat-settings');
      await screen.getByRole('textbox').first().fill('12,5');
      await expectAuditTextFits(screen);
      expect(await width()).toBe(320);
    });
  });
}
