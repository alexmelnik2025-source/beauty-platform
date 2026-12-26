import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const url = useAuditPreview();
const h = pl.happyHours;

for (const scenario of ['conflict', 'resume']) {
  test(scenario + ' keeps the draft and displays the latest promotions', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    const colleague = {
      id: 'web',
      kind: 'hours',
      weekdays: [1],
      start: '09:00',
      end: '11:00',
      discountPercent: 17,
      lastMinuteHours: null,
      staffIds: [],
      serviceIds: [],
    };
    let updated = false;
    const writes: unknown[] = [];
    await page.route('**' + auditBase + '/happy-hours', (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { rules: updated ? [colleague] : [] } });
      const body = route.request().postDataJSON();
      writes.push(body);
      if (!updated) {
        updated = true;
        return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      }
      return route.fulfill({
        json: { rules: [colleague, { ...body.rules[1], id: 'phone', weekdays: [] }] },
      });
    });
    await page.goto(url());
    await openBusinessMenu(page, h.open);
    const empty = page.getByText(h.empty, { exact: true });
    const size = () => empty.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const before = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(before * 2, 1);
    await button(h.add).click();
    await button(h.lastMinute).click();
    await field(h.lastMinuteHours).fill('12');
    await field(h.percent).fill('25');
    if (scenario === 'conflict') {
      await button(h.save).click();
      await expect(page.getByRole('alert')).toHaveText(pl.rights.changedMeanwhile);
      expect(writes).toMatchObject([{ expectedRuleIds: [] }]);
      await expectAuditTextFits(page.getByRole('alert'));
    } else {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      updated = true;
      await page.clock.setFixedTime(new Date(Date.now() + 3600000));
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'visibilityState');
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await expect(page.getByText('−17%', { exact: true })).toBeVisible();
    await expect(field(h.lastMinuteHours)).toHaveValue('12');
    await expect(field(h.percent)).toHaveValue('25');
    await button(h.save).click();
    await expect(page.getByText('−25%', { exact: true })).toBeVisible();
    expect(writes.at(-1)).toMatchObject({
      expectedRuleIds: ['web'],
      rules: [{ discountPercent: 17 }, { discountPercent: 25 }],
    });
  });
}

test('switching salons keeps an unfinished promotion in its own salon', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const first = {
    id: 'loc',
    name: 'Studio DR',
    city: 'Warszawa',
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    country: 'PL',
    organizationId: 'org',
  };
  const second = { ...first, id: 'other', name: 'Studio Rynek' };
  const locations = '**/v1/organizations/org/locations';
  await page.route(locations, (route) => route.fulfill({ json: [first, second] }));
  await page.route(locations + '/other', (route) => route.fulfill({ json: second }));
  await page.route(locations + '/other/**', (route) =>
    route.fallback({ url: route.request().url().replace('/other/', '/loc/') }),
  );
  await page.route(locations + '/*/happy-hours', (route) => route.fulfill({ json: { rules: [] } }));
  await page.goto(url());
  await button(first.name).click();
  await openBusinessMenu(page, h.open);
  await button(h.add).click();
  await button(h.lastMinute).click();
  const percent = page.getByRole('textbox', { name: h.percent, exact: true });
  await percent.fill('25');
  async function switchSalon(name: string) {
    await button(h.back).click();
    await openBusinessMenu(page, pl.changeSalon);
    await button(name).click();
    await openBusinessMenu(page, h.open);
  }
  await switchSalon(second.name);
  await button(h.add).click();
  await button(h.lastMinute).click();
  await expect(percent).toHaveValue('');
  await switchSalon(first.name);
  await expect(percent).toHaveValue('25');
});
