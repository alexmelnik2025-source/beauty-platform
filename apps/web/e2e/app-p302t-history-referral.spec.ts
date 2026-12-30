import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { referralWords } from '../../mobile-business/src/referralWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
const w = referralWords.pl;
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
});

async function enlarge(page: Page) {
  const heading = page.getByRole('heading').first();
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const original = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(original * 2, 1);
}

test('empty history announces the localized message and has a usable back button', async ({
  page,
}) => {
  await page.route('**/v1/organizations/org/audit-log*', (r) =>
    r.fulfill({ json: { items: [], next: null } }),
  );
  await page.goto(url());
  await openBusinessMenu(page, pl.history.open);
  const empty = page.getByRole('status').filter({ hasText: pl.history.empty });
  await expect(empty).toBeVisible();
  await enlarge(page);
  await expectAuditTextFits(empty);
  const back = page.getByRole('button', { name: pl.history.back, exact: true });
  await expectAuditTextFits(back);
  const box = await back.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
});

async function openReferral(page: Page, pending?: Promise<void>) {
  await page.route('**' + auditBase + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route('**' + auditBase + '/services', (r) => r.fulfill({ json: [] }));
  const puts: unknown[] = [];
  await page.route('**/v1/organizations/org/loyalty/referral', async (r) => {
    if (r.request().method() === 'PUT') {
      puts.push(r.request().postDataJSON());
      await pending;
    }
    await r.fulfill({
      json: {
        version: 3 + puts.length,
        enabled: true,
        friendPercent: 15,
        rewardGrosze: 2000,
        loyaltyEnabled: true,
        currency: 'PLN',
        friendsCame: 7000,
        bonusesGivenGrosze: 14000000,
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, pl.happyHours.open);
  await page.getByRole('button', { name: w.title, exact: true }).click();
  await expect(page.getByRole('switch', { name: w.toggle })).toBeVisible();
  return puts;
}

test('short referral choices fit inside their targets at 200%', async ({ page }) => {
  await openReferral(page);
  await enlarge(page);
  await expectAuditTextFits(page.getByTestId('referral-counters'));
  const broken = await page.getByRole('radio').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const range = document.createRange();
        range.selectNodeContents(button.firstElementChild!);
        const box = button.getBoundingClientRect();
        const lines = [...range.getClientRects()];
        return (
          Math.min(box.width, box.height) < 44 ||
          lines.some((line) => line.left < box.left || line.right > box.right)
        );
      })
      .map((button) => button.textContent),
  );
  expect(broken).toEqual([]);
});

test('changing the reward leaves the invalid discount marked', async ({ page }) => {
  const puts = await openReferral(page);
  await page
    .getByRole('radiogroup', { name: w.discount })
    .getByRole('radio', { name: w.other })
    .click();
  const percent = page.getByRole('textbox', { name: w.otherPercent });
  await percent.fill('150');
  await page.getByRole('button', { name: pl.happyHours.save, exact: true }).click();
  await expect(percent).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('radio', { name: '30 zł' }).click();
  await expect(percent).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(w.badPercent, { exact: false })).toBeVisible();
  await percent.fill('25');
  await expect(page.getByText(w.badPercent, { exact: false })).toHaveCount(0);
  expect(puts).toHaveLength(0);
});

test('a double press sends one update and locked choices announce disabled while saving', async ({
  page,
}) => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const puts = await openReferral(page, pending);
  const save = page.getByRole('button', { name: pl.happyHours.save, exact: true });
  try {
    await save.evaluate((el) => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
    await expect.poll(() => puts.length).toBe(1);
    await expect(save).toBeDisabled();
    await expect.soft(page.getByRole('switch')).toBeDisabled();
    await expect.soft(page.getByRole('radio', { name: '20%' })).toBeDisabled();
  } finally {
    finish();
  }
  await expect(page.getByRole('status')).toHaveText(w.saved);
  expect(puts).toHaveLength(1);
});

test('history labels unknown changes in Polish and loads older entries once', async ({ page }) => {
  let older = 0;
  await page.route('**/v1/organizations/org/audit-log*', (r) => {
    const before = new URL(r.request().url()).searchParams.get('before');
    if (before) older++;
    return r.fulfill({
      json: {
        items: [
          {
            id: before ? 'two' : 'one',
            action: 'future.change',
            entityName: before ? 'Anna' : 'Maria',
            actor: null,
            at: '2026-12-15T10:00:00Z',
          },
        ],
        next: before ? null : 'cursor',
      },
    });
  });
  await page.goto(url());
  await openBusinessMenu(page, pl.history.open);
  const entry = page.getByRole('listitem', {
    name: pl.history.otherChange + ': Maria. ' + pl.history.system,
  });
  await expect(entry).toBeVisible();
  const info = page.getByRole('button', {
    name: pl.navigation.more + ': ' + pl.history.title,
    exact: true,
  });
  const box = await info.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await enlarge(page);
  await expectAuditTextFits(entry);
  const more = page.getByRole('button', { name: pl.history.more, exact: true });
  await more.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(page.getByRole('listitem', { name: pl.history.otherChange + ': Anna' })).toHaveCount(
    1,
  );
  await expect(more).toHaveCount(0);
  expect(older).toBe(1);
});
