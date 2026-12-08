import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineBanner } from '../src/OfflineBanner';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.unstubAllGlobals());
it.each([true, false])(
  'renders a single alert and limits the Wi-Fi hint to development (dev=%s)',
  (dev) => {
    vi.stubGlobal('__DEV__', dev);
    const render = (notice: { retry: () => void } | null) =>
      renderToStaticMarkup(createElement(OfflineBanner, { t: pl, notice }));
    expect(render(null)).toBe('');
    const markup = render({ retry: vi.fn() });
    expect(markup.match(/role="alert"/g)).toHaveLength(1);
    expect(markup).toContain(pl.offline.title);
    expect(markup).toContain(pl.offline.retry);
    expect(markup.includes(pl.offline.hint)).toBe(dev);
  },
);
