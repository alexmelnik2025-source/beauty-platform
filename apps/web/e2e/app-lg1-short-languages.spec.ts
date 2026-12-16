import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(width + 'px with 130% text', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    for (const screen of ['Mój profil', 'Zespół i grafik']) {
      test(screen + ' shows short languages below the name', async ({ page }) => {
        await installAuditSession(page, 'staff', { manageTeam: true });
        const staff = {
          id: 'staff',
          userId: 'user',
          displayName: 'Ola',
          active: true,
          languages: ['en', 'be', 'ru', 'uk', 'pl'],
        };
        await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [staff] }));
        for (const resource of ['members', 'invitations'])
          await page.route('**/v1/organizations/org/' + resource, (r) => r.fulfill({ json: [] }));
        await page.goto(url());
        await openBusinessMenu(page, screen);
        const codes = page.getByText('PL UA RU BY EN', { exact: true });
        await expect(codes).toBeVisible();
        const size = () => codes.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(before * 1.3, 1);
        await expectAuditTextFits(codes);
        await expect(codes).toHaveAttribute(
          'aria-label',
          'Mówi: polski, ukraiński, rosyjski, białoruski, angielski',
        );
        await expect(codes).toHaveCSS('text-align', 'left');
        const name = (await page.getByText('Ola', { exact: true }).boundingBox())!;
        const box = (await codes.boundingBox())!;
        expect(box.x).toBeCloseTo(name.x, 0);
        expect(box.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
      });
    }
  });
}
