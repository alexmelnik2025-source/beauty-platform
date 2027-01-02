import { expect, type Locator, type Page } from '@playwright/test';

/** Two looks of a phone: the usual one, and a small dark one with large text. */
export const LOOKS = [
  { name: '390', width: 390, theme: 'Classic', text: 100 },
  { name: '320 dark, large text', width: 320, theme: 'Midnight', text: 130 },
] as const;
export type Look = (typeof LOOKS)[number];

const SKIN = ['#e8bd9b', '#c98f68', '#f0cdb0', '#8d5a3c'];
const HAIR = ['#2b211d', '#6b4329', '#b9854a', '#17171b', '#7a3b26'];
const BACK = ['#cfd8d3', '#d9cfc2', '#c7ccd9', '#e1d3d3', '#b9c4b4'];

/** A drawn head from behind: no photo of a real person belongs in a test. */
export function drawnWork(n: number, width = 800, height = 1000): string {
  const skin = SKIN[n % SKIN.length];
  const hair = HAIR[(n * 3) % HAIR.length];
  const back = BACK[(n * 2) % BACK.length];
  const long = n % 3 === 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="500" fill="${back}"/>
    <path d="M40 500c10-110 80-130 160-130s150 20 160 130z" fill="#3b4048"/>
    <rect x="155" y="270" width="90" height="120" rx="30" fill="${skin}"/>
    <ellipse cx="200" cy="210" rx="100" ry="125" fill="${skin}"/>
    <path d="${
      long
        ? 'M88 210C80 90 130 62 200 62s122 30 112 150c-2 90 6 150-20 170H108C84 340 92 290 88 210z'
        : 'M98 215C88 100 130 66 200 66s114 34 102 149c-20 26-52 38-102 38s-84-12-102-38z'
    }" fill="${hair}"/>
    <path d="M130 110c30-34 110-40 146-4" stroke="#ffffff" stroke-opacity=".18" stroke-width="12" fill="none" stroke-linecap="round"/>
  </svg>`;
}

/** Photos and their copies for every address of the API that gives a picture. */
export async function serveDrawnWorks(page: Page) {
  await page.route('**/v1/public/photos/**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const n = Number(/\d+$/.exec(id)?.[0] ?? 1);
    return route.fulfill({ contentType: 'image/svg+xml', body: drawnWork(n) });
  });
}

/** Large text of the phone; also for the screens opened later. */
export async function textSize(page: Page, { text }: Look, sample: Locator) {
  await expect(sample).toBeVisible();
  if (text === 100) return;
  await page.addStyleTag({ content: `* { -webkit-text-size-adjust: ${text}% !important }` });
}

/**
 * Nothing sticks out of the screen sideways, except inside rows that scroll by themselves and the
 * neighbouring tabs of the salon app, which wait beside the open one.
 */
export async function fitsScreen(page: Page) {
  const out = await page.evaluate(() => {
    const waiting = '[role=tabpanel][aria-hidden=true]';
    const beside = (el: Element) => {
      const { left, right } = el.getBoundingClientRect();
      return left >= innerWidth || right <= 0;
    };
    const scrolls = (el: Element | null): boolean =>
      el !== null &&
      (/(auto|scroll)/.test(getComputedStyle(el).overflowX)
        ? el.scrollWidth > el.clientWidth + 1 && el.clientWidth <= innerWidth
        : scrolls(el.parentElement));
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && (box.right > innerWidth + 1 || box.left < -1);
      })
      .filter((el) => !scrolls(el.parentElement))
      .filter((el) => !el.closest(waiting) && !(beside(el) && el.querySelector(waiting)))
      .map((el) => `${el.tagName} ${(el.textContent ?? '').slice(0, 40)}`);
  });
  expect(out).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => innerWidth),
  );
}

/** Buttons that a finger must hit: 44 px, as everywhere in the apps. */
export async function tappable(...controls: Locator[]) {
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.height, control.toString()).toBeGreaterThanOrEqual(43.5);
    expect(box.width, control.toString()).toBeGreaterThanOrEqual(43.5);
  }
}

export const shot = (page: Page, name: string, look?: Look) =>
  page.screenshot({
    path: `e2e/screenshots/${name}${look ? `-${look.width}${look.theme === 'Midnight' ? '-dark' : ''}` : ''}.png`,
  });
