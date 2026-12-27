import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';

test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 320, height: 640 },
  locale: 'pl-PL',
});

test('client tabs at 200% respond only to a primary button drag', async ({ page }) => {
  const preview = await serveApp('mobile-client');
  try {
    await page.route('**/v1/**', (route) => route.abort());
    await page.goto(preview.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const home = page.getByRole('tab', { name: 'Główna', exact: true });
    const bar = page.getByRole('tablist').filter({ has: home });
    await expect(home).toHaveAttribute('aria-selected', 'true');
    await expect(home.getByText('Główna')).toHaveCSS('font-size', '22px');
    await expect(bar).toBeInViewport({ ratio: 1 });
    const tabs = bar.getByRole('tab');
    await expect(tabs).toHaveCount(4);
    const centers = await tabs.evaluateAll((elements) =>
      elements.map((tab) => {
        const box = tab.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(tab.lastElementChild!);
        const text = range.getBoundingClientRect();
        return {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          fits:
            box.width >= 44 &&
            box.height >= 44 &&
            text.left >= box.left - 1 &&
            text.right <= box.right + 1 &&
            text.bottom <= box.bottom + 1,
        };
      }),
    );
    expect(centers.every(({ fits }) => fits)).toBe(true);
    for (const button of ['right', 'left'] as const) {
      await page.mouse.move(centers[0]!.x, centers[0]!.y);
      await page.mouse.down({ button });
      await page.mouse.move(centers[2]!.x, centers[2]!.y, { steps: 6 });
      await page.mouse.up({ button });
      await expect(
        button === 'right' ? home : bar.getByRole('tab', { name: 'Wizyty' }),
      ).toHaveAttribute('aria-selected', 'true');
    }
  } finally {
    preview.server.close();
  }
});
