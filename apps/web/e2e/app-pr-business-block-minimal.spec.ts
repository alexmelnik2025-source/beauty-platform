import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true });
    test('searches four specialists and saves weekly blocks for the selected person', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2027-01-04T08:00:00Z'));
      const names = ['Anna', 'Beata', 'Celina', 'Dorota'];
      await page.route('**' + auditBase + '/staff', (route) =>
        route.fulfill({
          json: names.map((displayName, index) => ({ id: 's' + index, displayName, active: true })),
        }),
      );
      let saved;
      await page.route('**' + auditBase + '/time-blocks/series', (route) => {
        saved = route.request().postDataJSON();
        return route.fulfill({ json: { items: [], skippedDates: [] } });
      });
      const b = pl.blocks;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.goto(app.url);
      await button(pl.day.actions).click();
      await button(b.add).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await expect(button('Dorota')).toHaveCount(0);
      await expect(button(b.moreWeeks)).toHaveCount(0);
      await button(b.who + ' · Anna').click();
      await page.getByRole('textbox', { name: pl.fieldHints.search }).fill('ORO');
      await expect(button('Beata')).toHaveCount(0);
      await expectAuditTextFits(button('Dorota'));
      await button('Dorota').click();
      await expectAuditTextFits(button(b.who + ' · Dorota'));
      await button(b.repeat).click();
      await button(b.fewerWeeks).click();
      await page.getByRole('textbox', { name: b.reason }).fill('Szkolenie');
      await button(b.save).click();
      await expect(page.getByRole('heading', { name: b.add })).toHaveCount(0);
      expect(saved).toMatchObject({ staffId: 's3', weeks: 7, reason: 'Szkolenie' });
    });
  });
}
