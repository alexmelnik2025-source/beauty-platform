import { createElement, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { PushVisit } from '../src/screens/PushVisit';
import { LoadingCards } from '../src/ui';

vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: vi.fn() }));
vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    ScrollView: vi.fn((props: React.ComponentProps<typeof ScrollView>) =>
      createElement(native.ScrollView, props),
    ),
    View: vi.fn((props: React.ComponentProps<typeof View>) => createElement(native.View, props)),
  };
});

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('exposes the pending visit from a notification as busy on web while keeping Back available', () => {
  const html = render(
    createElement(PushVisit, {
      api: new ClientApi('', { get: vi.fn(), set: vi.fn() }),
      t: pl,
      locale: 'pl',
      id: 'visit',
      onSessionEnded: vi.fn(),
      onBook: vi.fn(),
      onChanged: vi.fn(),
      onBack: vi.fn(),
    }),
  );
  expect(ScrollView).toHaveBeenCalled();
  expect(html).toContain('aria-label="' + pl.visit.back + '"');
  const progress = html.match(/<div[^>]*role="progressbar"[^>]*>/g);
  expect(progress).toHaveLength(1);
  expect(progress?.[0]).toContain('aria-label="' + pl.loading + '"');
  expect(progress?.[0]).toContain('aria-busy="true"');
});

it('makes the loading cards a single accessible native element for VoiceOver', () => {
  vi.mocked(View).mockClear();
  render(createElement(LoadingCards, { label: pl.loading }));
  const views = vi.mocked(View).mock.calls.map(([props]) => props);
  expect(views.filter((view) => view.accessible)).toEqual([
    expect.objectContaining({
      accessibilityRole: 'progressbar',
      accessibilityLabel: pl.loading,
      accessibilityState: { busy: true },
      pointerEvents: 'none',
    }),
  ]);
});
