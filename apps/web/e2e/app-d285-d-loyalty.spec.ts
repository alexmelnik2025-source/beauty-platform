import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const l = pl.loyalty;
const w = loyaltyWords.pl;
const path = '**/v1/organizations/org/loyalty/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', []);
  await reply('**' + auditBase + '/products', { products: [] });
  await reply(path + 'program', { enabled: true, version: 1, cashbackPercent: 5, earnRules: [] });
  await reply(path + 'transactions?*', []);
  await reply(path + 'bonus-rules', { rules: [] });
  await reply(path + 'tiers', {
    basis: 'spend',
    periodDays: 365,
    tiers: [{ id: 'gold', name: 'Gold', threshold: 25050, discountPercent: 5 }],
  });
  await openAuditSalon(page, preview());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, l.open).click();
  await button(page, l.tiers).click();
});

test('a fractional spending threshold needs editing before it can count visits', async ({
  page,
}) => {
  await button(page, w.visits).click();
  await expect(page.getByText(/NaN/)).toHaveCount(0);
  await expect(page.getByLabel('Od ilu wizyt (poziom 1)')).toHaveValue('250,50');
  await button(page, w.amount).click();
  await expect(page.getByText(/Gold .*95\s*zł/)).toBeVisible();
});

test('a delayed tier save keeps the next edit after returning to loyalty', async ({ page }) => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path + 'tiers', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await waiting;
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { ...body, tiers: [{ ...body.tiers[0], id: 'gold' }] } });
  });
  const period = page.getByLabel(l.tierPeriod, { exact: true });
  await period.fill('180');
  const sent = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/tiers'));
  await button(page, l.tiersSave).click();
  const request = await sent;
  try {
    await button(page, '‹ ' + l.title).click();
    await button(page, l.back).click();
    await button(page, l.open).click();
    await button(page, l.tiers).click();
    await expect(period).toHaveValue('180');
    await period.fill('210');
  } finally {
    release();
  }
  await (await request.response())!.finished();
  await expect(period).toHaveValue('210');
  await button(page, l.cancel).click();
  await expect(period).toHaveValue('180');
});

test('returning to promotions and adding a rule while a save is pending keeps the new input', async ({
  page,
}) => {
  await button(page, '‹ ' + l.title).click();
  await button(page, w.promos).click();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path + 'bonus-rules', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await waiting;
    const body = route.request().postDataJSON();
    await route.fulfill({
      json: { rules: body.rules.map((rule: object) => ({ ...rule, id: 'promo', staff: [] })) },
    });
  });
  await button(page, l.bonusChange).click();
  const sent = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/bonus-rules'));
  await button(page, l.bonusSave).click();
  const request = await sent;
  const name = page.getByLabel('Nazwa zasady 1', { exact: true });
  try {
    await button(page, '‹ ' + l.title).click();
    await button(page, l.back).click();
    await button(page, l.open).click();
    await button(page, w.promos).click();
    await button(page, l.bonusAdd).click();
    await name.fill('Weekend');
  } finally {
    release();
  }
  await (await request.response())!.finished();
  await expect(name).toHaveValue('Weekend');
  await button(page, l.bonusSave).click();
  await expect(page.getByText(l.bonusSaved)).toBeVisible();
  await expect(page.getByText('Weekend', { exact: true })).toBeVisible();
});
