import { expect, test, type Locator, type CDPSession } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import { dragWords } from '../../mobile-business/src/staffDrag';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
async function target(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function slide(touch: CDPSession, y: number, dx: number, steps: number) {
  const start = dx < 0 ? 260 : 40;
  for (let i = 0; i <= steps; i++) {
    await touch.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x: start + (dx * i) / steps, y }],
    });
  }
}
const end = (touch: CDPSession) =>
  touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    test.describe(locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, hasTouch: true, viewport: { width, height: 844 } });
      test('tab boundaries, interrupted swipe and staff order after reopening', async ({
        page,
      }) => {
        const t = DICTIONARIES[locale];
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const selected = async (name: string) => {
          await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
          await expect(page.getByRole('tabpanel', { name, exact: true })).toBeInViewport({
            ratio: 0.99,
          });
        };
        await installAuditSession(page, 'owner');
        let staff = Array.from({ length: 5 }, (_, i) => ({
          id: String(i),
          displayName: 'BP ' + i,
          sortOrder: i,
          active: true,
        }));
        const orders: string[][] = [];
        await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: staff }));
        await page.route('**' + auditBase + '/staff/order', (r) => {
          const ids: string[] = r.request().postDataJSON().staffIds;
          orders.push(ids);
          staff = staff.map((row) => ({ ...row, sortOrder: ids.indexOf(row.id) }));
          return r.fulfill({ json: staff });
        });
        await page.route('**/organizations/org/{members,invitations}', (r) =>
          r.fulfill({ json: [] }),
        );
        await page.goto(url());
        const { calendar, more } = t.navigation;
        await selected(calendar);
        const label = tab(calendar).getByText(calendar, { exact: true });
        const size = () => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(original * 1.3, 1);
        for (const name of [calendar, t.clients.open, t.shop.open, more]) await target(tab(name));
        const touch = await page.context().newCDPSession(page);
        const date = page.getByTestId('calendar-date');
        await expect(date).toBeVisible();
        const box = (await date.boundingBox())!;
        const y = box.y + box.height / 2;
        await slide(touch, y, 165, 3);
        await end(touch);
        await selected(calendar);
        await slide(touch, y, -165, 3);
        await end(touch);
        await selected(t.clients.open);
        await slide(touch, 410, -165, 24);
        await expect(tab(t.clients.open)).toHaveAttribute('aria-selected', 'true');
        await end(touch);
        await selected(t.shop.open);
        await slide(touch, 410, 165, 6);
        const shop = page.getByRole('tabpanel', { name: t.shop.open, exact: true });
        await expect.poll(async () => (await shop.boundingBox())!.x).toBeGreaterThan(100);
        await tab(more).evaluate((el) => (el as HTMLElement).click());
        await selected(more);
        await end(touch);
        await slide(touch, 410, -165, 3);
        await end(touch);
        await selected(more);
        await button(t.businessMenu.teamAndHours).click();
        const open = button(t.schedule.teamOpen);
        await open.click();
        await expect(page.getByText(dragWords[locale].hint)).toBeVisible();
        const handle = button('BP 0').locator('..').getByText('≡').locator('..');
        await expect(handle).toHaveAttribute('aria-hidden', 'true');
        const point = await target(handle);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await page.waitForTimeout(520);
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...point, y: point.y + 120 }],
        });
        await expect
          .poll(async () => (await handle.boundingBox())!.y)
          .toBeGreaterThan(point.y + 50);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await expect.poll(async () => (await target(handle)).y).toBeCloseTo(point.y, 0);
        expect(orders).toEqual([]);
        const last = await target(button('BP 4'));
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.waitForTimeout(520);
        await page.mouse.move(point.x, last.y + 60, { steps: 10 });
        await page.mouse.up();
        await expect(page.getByText(t.staffProfile.orderSaved)).toBeVisible();
        expect(orders).toEqual([['1', '2', '3', '4', '0']]);
        await button(t.schedule.back).click();
        await open.click();
        await expect(page.getByRole('button', { name: /^BP / })).toHaveText([
          'BP 1',
          'BP 2',
          'BP 3',
          'BP 4',
          'BP 0',
        ]);
        await button(t.schedule.back).click();
        await button(t.team.back).click();
        await selected(more);
        staff = staff.slice(0, 1);
        await button(t.businessMenu.teamAndHours).click();
        await open.click();
        await target(button('BP 0'));
        await expect(page.getByText('≡', { exact: true })).toHaveCount(0);
        await expect(page.getByText(t.schedule.teamHint)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      });
    });
  }
