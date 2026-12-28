import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

for (const empty of [true, false]) {
  test(`salon picker at 200% text with ${empty ? 'no salons' : 'same-name branches'}`, async ({
    page,
  }) => {
    await installAuditSession(page, 'owner');
    const name = 'Studio na Starym Mieście';
    const cities = ['Kraków', 'Gdańsk'];
    await page.route('**/v1/organizations/org/locations', (route) =>
      route.fulfill({
        json: empty
          ? []
          : cities.map((city, i) => ({ id: i ? 'other' : 'loc', name, city, currency: 'PLN' })),
      }),
    );
    await page.goto(url());
    const title = page.getByRole('heading', { name: pl.salons.title });
    await expect(title).toBeVisible();
    const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(original * 2);
    await expectAuditTextFits(title);
    for (const button of await page.getByRole('button').all()) {
      await expectAuditTextFits(button);
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    const choices = page.getByRole('button', { name, exact: true });
    if (empty) {
      await expectAuditTextFits(page.getByText(pl.salons.none, { exact: true }));
      await expect(page.getByRole('button', { name: pl.salons.create })).toBeVisible();
      return;
    }
    for (const city of cities) {
      await expect(choices.filter({ hasText: city })).toHaveAccessibleDescription(
        'Studio DR · ' + city + ' · ' + pl.salons.role.owner,
      );
    }
    await choices.first().dblclick();
    await expect(page.getByRole('tab', { name: pl.navigation.more, exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}
