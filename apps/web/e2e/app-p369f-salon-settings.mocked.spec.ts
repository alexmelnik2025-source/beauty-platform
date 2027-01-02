import { expect, test, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { languageNames } from '../../mobile-business/src/languageNames';
import { auditBase, installAuditSession, salon, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const w = pl.settings;
const location = '**' + auditBase;
const org = '**/v1/organizations/org';
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const save = (page: Page) => button(page, w.save);

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.goto(url());
  const more = page.getByRole('tab', { name: pl.navigation.more, exact: true });
  const size = () =>
    more.getByText(pl.navigation.more).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 150% !important }' });
  expect(await size()).toBeCloseTo(normal * 1.5, 1);
  await more.click();
  await button(page, pl.navigation.settings).click();
});

// Keep the first write pending through both clicks. Reads used to reconcile lost replies still work.
async function interrupt(
  page: Page,
  path: string,
  method: 'PATCH' | 'PUT',
  body: unknown,
  retry: (route: Route, attempt: number) => Promise<void>,
) {
  const writes: unknown[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path, async (route) => {
    const request = route.request();
    if (request.method() !== method) return route.fallback();
    writes.push(request.postDataJSON());
    if (writes.length > 1) return retry(route, writes.length);
    await held;
    await route.abort('connectionreset');
  });
  const action = save(page);
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  try {
    await action.dblclick();
    await expect.poll(() => writes.length).toBe(1);
    await expect(action).toBeDisabled();
    expect(writes).toEqual([body]);
  } finally {
    release();
  }
  await expect(action).toBeEnabled();
  await expect(page.getByText(pl.offline.title).first()).toBeVisible();
  await expect(page.getByText(pl.salon.saved, { exact: true })).toHaveCount(0);
  return writes;
}

function fail(route: Route, status: number) {
  return route.fulfill({
    status,
    json: { error: { code: 'ERROR', message: 'Failed', details: [] } },
  });
}

test('company retries the trimmed address and normalized NIP after a disconnect and 500', async ({
  page,
}) => {
  const company = {
    id: 'org',
    name: 'Studio DR',
    address: 'Rynek 1',
    nip: '5260001246',
    registryNumber: null,
    country: 'PL',
    role: 'owner',
    createdAt: salon.createdAt,
  };
  await page.route(org, (r) => r.fulfill({ json: company }));
  await page.route(location + '/legal-templates', (r) =>
    r.fulfill({ json: { bookingTerms: 'Terms', privacyPolicy: 'Policy', missing: [] } }),
  );
  await button(page, w.legal.title).click();
  const row = button(page, w.legal.company + ': ' + w.legal.filled);
  await row.click();
  const nip = page.getByRole('textbox', { name: w.legal.nip });
  const address = page.getByRole('textbox', { name: w.legal.address });
  await address.fill('  Rynek 8  ');
  await nip.fill('525-000-10-09');
  const body = { address: 'Rynek 8', nip: '5250001009' };
  const writes = await interrupt(page, org, 'PATCH', body, (route, n) => {
    if (n === 2) return fail(route, 500);
    Object.assign(company, route.request().postDataJSON());
    return route.fulfill({ json: company });
  });
  await save(page).click();
  await expect(page.getByText(pl.error.generic, { exact: true })).toBeVisible();
  await expect(nip).toHaveValue('525-000-10-09');
  await expect(address).toHaveValue('  Rynek 8  ');
  await save(page).click();
  await row.click();
  await expect(nip).toHaveValue(body.nip);
  await expect(address).toHaveValue(body.address);
  expect(writes).toEqual([body, body, body]);
});

test('booking horizon survives a disconnect and a concurrent change to another rule', async ({
  page,
}) => {
  await button(page, pl.salon.rules).click();
  await button(page, new RegExp('^' + w.rules.horizon)).click();
  await page.getByRole('radio').first().click();
  const body = { version: 1, bookingHorizonDays: 14 };
  const fresh = { ...salon, version: 2, slotStepMinutes: 5 };
  const writes = await interrupt(page, location, 'PATCH', body, async (route, n) => {
    if (n === 2) {
      await page.route(location, (r) =>
        r.request().method() === 'GET' ? r.fulfill({ json: fresh }) : r.fallback(),
      );
      return fail(route, 409);
    }
    await route.fulfill({ json: { ...fresh, ...route.request().postDataJSON(), version: 3 } });
  });
  await save(page).click();
  await expect(page.getByText(pl.salon.changedMeanwhile)).toBeVisible();
  await expect(page.getByText('10:00, 10:05, 10:10…')).toBeVisible();
  await save(page).click();
  await expect(page.getByText(pl.salon.saved, { exact: true })).toBeVisible();
  expect(writes).toEqual([body, body, { ...body, version: 2 }]);
});

test('booking questions survive a disconnect and a 401 during retry', async ({ page }) => {
  await button(page, pl.salon.questions).click();
  const note = page.getByRole('switch', { name: w.questions.note });
  await note.click();
  const body = { version: 1, askNote: true };
  const writes = await interrupt(page, location, 'PATCH', body, (route, n) =>
    n === 2
      ? fail(route, 401)
      : route.fulfill({ json: { ...salon, ...route.request().postDataJSON(), version: 2 } }),
  );
  await expect(note).toBeChecked();
  const refresh = page.waitForRequest('**/v1/auth/refresh');
  await save(page).click();
  await refresh;
  await expect(page.getByText(pl.salon.saved, { exact: true })).toBeVisible();
  await expect(note).toBeChecked();
  await expect(save(page)).toHaveCount(0);
  expect(writes).toEqual([body, body, body]);
});

test('language retry preserves another language added by the specialist after a failed save', async ({
  page,
}) => {
  const anna = { id: 'staff', active: true, displayName: 'Anna', languages: ['pl'] };
  await page.route(location + '/staff', (r) => r.fulfill({ json: [anna] }));
  await button(page, pl.salon.languages).click();
  await button(page, w.languages.add).click();
  await button(page, 'Deutsch: ' + languageNames.pl.de).click();
  const selected = page.getByRole('checkbox', { name: 'Anna' });
  await selected.click();
  const body = { languages: ['pl', 'de'] };
  const writes = await interrupt(
    page,
    location + '/staff/staff/languages',
    'PUT',
    body,
    (route, n) => {
      if (n === 2) return fail(route, 500);
      anna.languages = route.request().postDataJSON().languages;
      return route.fulfill({ json: anna });
    },
  );
  await save(page).click();
  await expect(page.getByText(pl.error.generic, { exact: true })).toBeVisible();
  await expect(selected).toBeChecked();
  anna.languages.push('uk');
  await save(page).click();
  await expect(button(page, 'Deutsch: Anna')).toBeVisible();
  await expect(button(page, 'Українська: Anna')).toBeVisible();
  expect(writes).toEqual([body, body, { languages: ['pl', 'uk', 'de'] }]);
});
