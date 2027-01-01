import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-business/src/locales/pl';
import { shopPolicyWords } from '../../mobile-business/src/screens/shopPolicyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { openCourier } from './shop-screens';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test('Mój sklep: tabs, delivery, reservation and seller consent at 200% on 320px', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  const seller = { id: 'seller', name: 'Studio DR', locationIds: ['loc'], status: 'draft' };
  await page.route('**/organizations/org/sellers', (route) => route.fulfill({ json: [seller] }));
  await page.route('**/organizations/org/sellers/seller/profile', (route) =>
    route.fulfill({
      json: {
        seller,
        profile: null,
        countries: [{ iso2: 'PL', name: 'Polska' }],
        permittedCountries: ['PL'],
        agreementVersion: '1',
      },
    }),
  );
  await openAuditSalon(page, url());
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab(t.shop.open).click();
  const words = simpleShopWords.pl;
  const settings = page.getByRole('button', { name: words.settings, exact: true });
  const label = settings.getByText(t.navigation.shopSettingsTab);
  const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  const sell = page.getByRole('button', { name: words.sell, exact: true });
  const hand = page.getByRole('button', { name: words.hand, exact: true });
  const offset = async () => (await hand.boundingBox())!.y - (await sell.boundingBox())!.y;
  expect(await offset()).toBe(0);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(320);
  await expectAuditTextFits(sell);
  await expectAuditTextFits(hand);
  await expectAuditTextFits(settings);
  await expect.poll(offset).toBeGreaterThan(0);
  await settings.click();
  await openCourier(page);
  await page.getByLabel(t.shipping.enable, { exact: true }).click();
  for (const text of [t.shipping.price, t.shipping.threshold, t.shipping.note])
    await expectAuditTextFits(page.getByText(text, { exact: false }));
  const note = page.getByLabel(t.shipping.note, { exact: true });
  await note.fill('Odbiór po uzgodnieniu terminu');
  await expect(note).toHaveValue('Odbiór po uzgodnieniu terminu');
  await expectAuditTextFits(page.getByText(t.shipping.returns));
  await expectAuditTextFits(page.getByRole('button', { name: t.shipping.save }));
  await page.getByRole('button', { name: t.sellerProfile.title }).click();
  const consent = page.getByRole('checkbox');
  await consent.click();
  await expect(consent).toContainText('✓');
  await expectAuditTextFits(consent);
  const w = shopPolicyWords.pl;
  const hold = page.getByRole('button', { name: new RegExp('^' + w.hold) });
  await expectAuditTextFits(hold);
  const title = hold.getByText(w.hold);
  const value = hold.getByText(/7 dni/);
  expect((await value.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await title.boundingBox())!.y + (await title.boundingBox())!.height,
  );
  await hold.click();
  await expectAuditTextFits(page.getByRole('radio', { checked: true }));
  await expectAuditTextFits(page.getByRole('button', { name: w.done }));
});
