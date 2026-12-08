import { expect, type Locator } from '@playwright/test';

export const auditLocales = ['pl', 'en', 'uk', 'ru'] as const;

// Expo web specifies typography in pixels. Scale the actual font and line spacing while
// keeping the viewport fixed. Newly mounted screens share these stylesheet rules.
export async function enlargeText(sample: Locator, expectedWidth = 320) {
  await expect(sample).toBeVisible();
  const { original, enlarged, width } = await sample.evaluate((element) => {
    const original = parseFloat(getComputedStyle(element).fontSize);
    for (const sheet of document.styleSheets) {
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const property of ['font-size', 'line-height']) {
          const size = rule.style.getPropertyValue(property);
          if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 1.3 + 'px');
        }
      }
    }
    return {
      original,
      enlarged: parseFloat(getComputedStyle(element).fontSize),
      width: document.documentElement.clientWidth,
    };
  });
  expect(enlarged).toBeCloseTo(original * 1.3, 1);
  expect(width).toBe(expectedWidth);
}

export async function expectFits(element: Locator) {
  await expect(element).toBeVisible();
  const layout = await element.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return {
      withinWidth: box.left >= -1 && box.right <= document.documentElement.clientWidth + 1,
      contentFits: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  expect(layout).toEqual({ withinWidth: true, contentFits: true, pageWidth: 320 });
}
