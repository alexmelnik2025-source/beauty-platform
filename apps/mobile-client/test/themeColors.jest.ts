import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BRAND_COLORS, THEMES, type ThemeName } from '../src/palette';
import { paletteOf, type Palette } from '../src/theme';

jest.mock('react-native', () => ({
  Platform: { select: () => ({}) },
  StyleSheet: { create: (styles: unknown) => styles },
}));

const files = [
  'src/OpenNow.tsx',
  'src/ReviewCard.tsx',
  'src/SalonMap.tsx',
  'src/TabBarLens.tsx',
  'src/TierBadge.tsx',
  'src/screens/BonusesView.tsx',
  'src/screens/BookingProductsCard.tsx',
  'src/screens/BookingScreen.tsx',
  'src/screens/SalonReviews.tsx',
  'src/screens/SalonScreen.tsx',
  'src/screens/UpcomingVisitCard.tsx',
  'src/screens/VisitPayment.tsx',
  'src/screens/VisitScreen.tsx',
  'src/screens/VisitWishes.tsx',
  'src/screens/VisitsScreen.tsx',
  'src/screens/VouchersView.tsx',
  'src/screens/WalletProgress.tsx',
  'src/screens/WalletTabs.tsx',
  'src/screens/WaitlistPanel.tsx',
  'src/screens/home/HomeCategories.tsx',
  'src/screens/home/HomeSalonCard.tsx',
  'src/screens/market/MarketCatalog.tsx',
  'src/screens/market/MarketProduct.tsx',
  'src/screens/market/ProductCard.tsx',
];

it.each(files)('%s uses theme colors', (file) => {
  const source = readFileSync(resolve(__dirname, '..', file), 'utf8');
  expect(source).not.toMatch(/#[a-f\d]{3,8}\b/i);
});

function luminance(hex: string) {
  expect(hex).toMatch(/^#[a-f\d]{6}$/i);
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

type Token = { [K in keyof Palette]: Palette[K] extends string ? K : never }[keyof Palette];
const pairs: [Token, Token][] = [
  ['success', 'successSurface'],
  ['success', 'card'],
  ['card', 'success'],
  ['card', 'ink'],
  ['onAccent', 'accent'],
  ['onSegment', 'segment'],
  ['onHero', 'hero'],
  ['heroMuted', 'hero'],
  ['heroQuiet', 'hero'],
  ['segmentMuted', 'quiet'],
  ['warning', 'warningSurface'],
  ['danger', 'dangerSurface'],
  ['warm', 'warmSurface'],
  ['ink', 'quiet'],
  ['chipInk', 'line'],
  ['silverText', 'silverEdge'],
  ['silverText', 'silverHighlight'],
  ['white', 'mapPin'],
  ['white', 'catalogHeader'],
  ['ink', 'dealSurface'],
  ['inStock', 'card'],
  ['salonPlaceholderText', 'salonPlaceholder'],
  ['tabActive', 'card'],
  ['tabInactive', 'card'],
  ['tabActive', 'soft'],
  ['tabInactive', 'soft'],
  ['ink', 'categorySurface'],
];

for (const surface of ['card', 'background', 'soft'] as const) {
  for (const text of ['ink', 'muted', 'open', 'danger'] as const) {
    pairs.push([text, surface]);
  }
}

function contrast(theme: ThemeName, brand: string | null, text: Token, surface: Token) {
  const palette = paletteOf(theme, brand);
  const a = luminance(palette[text]);
  const b = luminance(palette[surface]);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe.each(THEMES)('%s', (theme) => {
  it.each(pairs)('%s on %s meets WCAG AA for normal text', (text, surface) => {
    expect(contrast(theme, null, text, surface)).toBeGreaterThanOrEqual(4.5);
  });

  const branded: [Token, Token][] = [
    ['onAccent', 'accent'],
    ['onSegment', 'segment'],
    ['ink', 'soft'],
    ['muted', 'soft'],
  ];
  it.each(branded)('%s on %s stays readable with every salon colour', (text, surface) => {
    for (const brand of BRAND_COLORS)
      expect(contrast(theme, brand, text, surface)).toBeGreaterThanOrEqual(4.5);
  });
});
