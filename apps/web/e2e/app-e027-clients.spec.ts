import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { installAuditSession, useAuditPreview, expectAuditTextFits } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const base = '**/v1/organizations/org/customers';
const client = {
  id: 'a',
  name: 'Ada Nowak',
  phone: '+48600123456',
  email: null,
  locale: 'pl',
  version: 1,
  tags: [],
  note: null,
  marketingConsent: null,
  summary: {},
  visits: [],
  products: { purchases: [], totals: [] },
};
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test('erasing a searched client clears the search and stale list on Back', async ({ page }) => {
  await installAuditSession(page, 'owner');
  let erased = false;
  await page.route(base + '?*', (route) =>
    erased ? route.abort('internetdisconnected') : route.fulfill({ json: [client] }),
  );
  await page.route(base + '/a', (route) =>
    route.fulfill({
      json: erased
        ? { ...client, name: '—', phone: null, version: 2, anonymizedAt: '2026-12-26T10:00:00Z' }
        : client,
    }),
  );
  await page.route(base + '/a/anonymize', (route) => {
    erased = true;
    return route.fulfill({
      json: { id: 'a', visitsKept: 0, anonymizedAt: '2026-12-26T10:00:00Z' },
    });
  });
  await page.goto(url());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: t.clients.open, exact: true }).click();
  const input = page.getByRole('textbox', { name: t.clients.search });
  await expect(input).toBeVisible();
  const size = () => input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(before * 2, 1);
  await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).searchParams.get('search') === client.phone),
    input.fill(client.phone),
  ]);
  const row = button(t.clients.card + ': ' + client.name);
  await expectAuditTextFits(row);
  await row.click();
  await button(t.navigation.more).click();
  await button(t.clientPrivacy.erase).click();
  await expectAuditTextFits(button(t.clientPrivacy.yes));
  await button(t.clientPrivacy.yes).click();
  await expect(page.getByRole('heading', { name: '—', exact: true })).toBeVisible();
  await button(t.clients.back).click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(row).toHaveCount(0);
  await expect(page.getByText(client.phone)).toHaveCount(0);
});
