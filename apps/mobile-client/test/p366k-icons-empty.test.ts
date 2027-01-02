import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Image, Pressable, Text, View, type TextProps, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProfileEmpty, ProfileCatalogContext } from '../src/screens/ProfileEmpty';
import { HomeIcon } from '../src/screens/home/HomeIcon';
import { ProfileIcon } from '../src/screens/profile/ProfileIcon';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    Text: vi.fn((props: TextProps) => h(web.Text, props)),
    View: vi.fn((props: ViewProps) => h(web.View, props)),
    Image: vi.fn(() => null),
  };
});
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return {
    ...ui,
    colors: { ...ui.colors, background: '#121212', muted: '#ccc', ink: '#fff', tabActive: '#aff' },
  };
});
beforeEach(() => vi.clearAllMocks());

it('allows long status and catalog labels to wrap at 320px and 200% text', () => {
  const message = 'Нет записей\n' + 'А'.repeat(60);
  const action = 'Открыть каталог услуг';
  const html = render(
    h(
      View,
      { style: { width: 320 } },
      h(ProfileCatalogContext.Provider, { value: vi.fn() }, h(ProfileEmpty, { message, action })),
    ),
  );
  expect(html).toContain('aria-label="' + action + '"');
  expect(html.match(/role="status"/g)).toHaveLength(1);
  const texts = vi.mocked(Text).mock.calls.map(([props]) => props);
  expect(texts.map((p) => p.children)).toEqual([message, action]);
  expect(texts[0]).toMatchObject({
    'aria-live': 'polite',
    style: { color: '#ccc', whiteSpace: 'pre-line', overflowWrap: 'anywhere' },
  });
  for (const props of texts) {
    expect(props.allowFontScaling).not.toBe(false);
    expect(props.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    expect(props.numberOfLines ?? 0).toBe(0);
    expect(props.adjustsFontSizeToFit).not.toBe(true);
  }
});

it.each([
  ['language', '#aff'],
  ['favorites', '#fff'],
] as const)(
  'keeps only the parent label for paired home and %s icons on a dark surface',
  (name, tintColor) => {
    const html = render(
      h(
        Pressable,
        {
          accessibilityRole: 'button',
          accessibilityLabel: 'Выбрать',
          style: { width: 320, backgroundColor: '#121212' },
        },
        h(HomeIcon, { name: 'brows_lashes', size: 24 }),
        h(ProfileIcon, { name }),
      ),
    );
    expect(html.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Выбрать"']);
    const images = vi.mocked(Image).mock.calls.map(([props]) => props);
    expect(images).toMatchObject([
      { accessible: false, 'aria-hidden': true, style: { width: 24, height: 24 } },
      { accessible: false, style: { tintColor } },
    ]);
    expect(vi.mocked(View).mock.calls[0]![0]).toMatchObject({
      'aria-hidden': true,
      style: { backgroundColor: '#121212', padding: 3 },
    });
    for (const image of images) {
      expect(image.accessibilityLabel).toBeUndefined();
      expect(image.alt).toBeUndefined();
    }
  },
);
