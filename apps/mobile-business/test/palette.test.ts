import { describe, expect, it } from 'vitest';
import {
  accentText,
  BASE,
  BRAND_COLORS,
  brandOf,
  contrast,
  edgeOf,
  isTheme,
  mix,
  readableOn,
  textOn,
  THEMES,
  withBrand,
} from '../src/palette';

describe('colour maths', () => {
  it('measures contrast like WCAG', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('mixes two colours by share', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('writes white on dark fills and black on light ones', () => {
    expect(textOn('#A72B61')).toBe('#ffffff');
    expect(textOn('#F8E492')).toBe('#111111');
    expect(textOn('#D1F892')).toBe('#111111');
  });

  it('moves a colour only as far as it has to', () => {
    expect(readableOn('#F8E492', '#1e1e1e')).toBe('#F8E492');
    expect(contrast('#761F35', '#1e1e1e')).toBeLessThan(4.5);
    expect(contrast(readableOn('#761F35', '#1e1e1e'), '#1e1e1e')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(readableOn('#BBDFF9', '#ffffff'), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('accepts only real colours of a salon; black and nonsense mean none', () => {
    expect(brandOf('#a72b61')).toBe('#A72B61');
    for (const none of [null, undefined, '', '#111111', 'red', '#fff', '#12345G', 7, {}])
      expect(brandOf(none)).toBeNull();
  });

  it('knows its own themes', () => {
    expect(THEMES.every(isTheme)).toBe(true);
    for (const other of ['Sand', 'classic', null, undefined, ''])
      expect(isTheme(other)).toBe(false);
  });
});

describe.each(THEMES)('%s', (theme) => {
  const base = BASE[theme];

  it('keeps text readable on every surface', () => {
    for (const surface of [base.page, base.card, base.soft]) {
      expect(contrast(base.ink, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(base.muted, surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(base.field, base.card)).toBeGreaterThanOrEqual(3);
  });

  it.each(['own', ...BRAND_COLORS])('paints buttons and chosen things readably: %s', (color) => {
    const palette = color === 'own' ? base : withBrand(base, color);
    const { accent } = palette;
    expect(contrast(textOn(accent), accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accentText(palette), palette.card)).toBeGreaterThanOrEqual(4.5);
    // Chips and the tab track take a hint of the salon's colour; their text does not change.
    expect(contrast(palette.ink, palette.soft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.muted, palette.soft)).toBeGreaterThanOrEqual(4.5);
    // A button must be seen: by itself, or by its edge (the edge is a hint, not the only sign).
    const edge = edgeOf(accent, palette.dark);
    if (palette.dark) {
      expect(edge).toBeNull();
      expect(contrast(accent, palette.card)).toBeGreaterThanOrEqual(4.5);
    } else if (contrast(accent, palette.card) < 3) {
      expect(edge).not.toBeNull();
      expect(contrast(edge!, palette.card)).toBeGreaterThan(contrast(accent, palette.card));
    } else expect(edge).toBeNull();
    // Nothing but the accent and the soft tint belongs to the salon.
    expect({ ...palette, accent: '', soft: '' }).toEqual({ ...base, accent: '', soft: '' });
  });
});
