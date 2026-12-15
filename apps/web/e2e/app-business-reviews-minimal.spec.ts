import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL' });

const url = useAuditPreview();
const r = pl.reviews;
for (const width of [320, 390]) {
  for (const empty of [true, false]) {
    test(`Opinie at ${width}px, 130% text, ${empty ? 'empty' : 'with reviews'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await installAuditSession(page, 'owner');
      const review = {
        id: 'one',
        rating: 5,
        text: 'Świetne strzyżenie!',
        reply: null,
        staffName: 'Jan',
        customerName: 'Anna',
        serviceName: 'Broda',
        visitStartAt: '2026-12-01T10:00:00Z',
      };
      await page.route('**' + auditBase + '/reviews', (route) =>
        route.fulfill({
          json: {
            items: empty ? [] : [review],
            count: empty ? 0 : 1,
            average: empty ? null : 5,
            stars: [0, 0, 0, 0, empty ? 0 : 1],
            unanswered: empty ? 0 : 1,
            staff: [],
            services: [],
            enabled: false,
            nextBefore: null,
          },
        }),
      );
      let settings = { enabled: false, version: 1, requestHours: 24 };
      await page.route('**' + auditBase + '/review-settings', (route) => {
        if (route.request().method() === 'PUT') {
          expect(route.request().postDataJSON()).toEqual({
            enabled: true,
            requestHours: 3,
            version: 1,
          });
          settings = { enabled: true, requestHours: 3, version: 2 };
        }
        return route.fulfill({ json: settings });
      });
      await page.goto(url());
      await openBusinessMenu(page, r.open);
      const heading = page.getByRole('heading', { name: r.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await expect(page.getByText(empty ? r.none : review.text, { exact: true })).toBeInViewport();
      if (!empty) await expect(page.getByText('★ 5,0 · opinie: 1')).toBeInViewport();
      await expect(button(r.save)).toBeHidden();
      await expect(button(r.csv)).toBeHidden();
      await expect(page.getByText(r.settingsHint)).toBeHidden();
      await button(r.info).click();
      await expect(page.getByText(r.settingsHint)).toBeVisible();
      await button(r.info).click();
      await button(r.options).click();
      await button(r.collect).click();
      await button('Poproś po 3 godz. od końca wizyty').click();
      await button(r.save).click();
      await expect(page.getByRole('status').filter({ hasText: r.saved })).toBeVisible();
      expect(settings).toEqual({ enabled: true, requestHours: 3, version: 2 });
      await button(r.options).click();
      await expect(button(r.save)).toBeHidden();
    });
  }
}
