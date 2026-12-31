import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, expectAuditTextFits } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.use({ isMobile: true, locale: 'pl-PL' });

for (const width of [320, 390]) {
  test('pickup and confirmed cancellation at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await installAuditSession(page, 'owner');
    const o = pl.businessMenu.orders;
    const ids = ['ewa', 'jan'];
    const writes: string[] = [];
    await page.route('**' + auditBase + '/shop/orders', (route) =>
      route.fulfill({ json: { orders: [] } }),
    );
    await page.route('**/shop/reservations?status=*', (route) =>
      route.fulfill({
        json: {
          currency: 'PLN',
          openCount: ids.length,
          orders: route.request().url().endsWith('=open')
            ? ids.map((id) => ({
                id,
                appointmentId: 'visit',
                name: 'Szampon',
                clientName: id,
                quantity: 1,
                totalGrosze: 2500,
                visitDate: '2026-12-08',
                visitTime: '15:30',
                staffName: 'Anna',
                status: 'reserved',
                canHandOver: true,
                canCancel: true,
              }))
            : [],
        },
      }),
    );
    await page.route('**/appointments/visit/reservations/*/*', (route) => {
      const [id, action] = new URL(route.request().url()).pathname.split('/').slice(-2);
      writes.push(route.request().method() + ' ' + id + '/' + action);
      ids.splice(ids.indexOf(id!), 1);
      return route.fulfill({ json: { reservations: [] } });
    });
    await page.goto(app.url);
    await openBusinessMenu(page, o.title);
    const heading = page.getByRole('heading', { name: o.title, exact: true });
    const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await size()).toBeCloseTo(normal * 1.3, 1);
    const ewa = page.getByRole('group', { name: /Szampon · ewa/ });
    const jan = page.getByRole('group', { name: /Szampon · jan/ });
    const menu = jan.getByRole('button', { name: o.handOver });
    const sheet = page.getByTestId('order-sheet');
    const cancel = sheet.getByRole('button', { name: o.cancel, exact: true });
    const hand = ewa.getByRole('button', { name: o.handOver });
    await expect(jan.getByRole('button')).toHaveCount(1);
    await expect(cancel).toHaveCount(0);
    for (const control of [hand, menu]) {
      await expectAuditTextFits(control);
      const box = await control.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await hand.click();
    expect(writes).toEqual([]);
    await sheet.getByRole('button', { name: o.confirmHand }).click();
    await expect(ewa).toHaveCount(0);
    await menu.click();
    await cancel.click();
    await expect(sheet.getByRole('alert')).toHaveText(pl.shipping.confirm);
    await sheet.getByRole('button', { name: pl.shipping.back }).last().click();
    await expect(sheet.getByRole('alert')).toHaveCount(0);
    await sheet.getByRole('button', { name: pl.shipping.back }).click();
    await expect(cancel).toHaveCount(0);
    await menu.click();
    await cancel.click();
    await expect.poll(() => writes).toEqual(['POST ewa/hand-over']);
    await cancel.click();
    const status = page.getByRole('status');
    await expect(status).toHaveText(o.emptyOpen);
    await page.getByRole('button', { name: o.tabDone }).click();
    await expect(status).toHaveText(o.emptyDone);
    await expectAuditTextFits(status);
    expect(writes).toEqual(['POST ewa/hand-over', 'POST jan/cancel']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
