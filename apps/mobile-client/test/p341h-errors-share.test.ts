import { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { formFailure } from '../src/errors';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { FormFeedback } from '../src/FormFeedback';
import { QrView } from '../src/QrView';
import { shareTools } from '../src/screens/shareTools';
import { shareSalon } from '../src/share';

const { platform, nativeShare, copy } = vi.hoisted(() => ({
  platform: { OS: 'web', select: (options: { web: unknown }) => options.web },
  nativeShare: vi.fn(),
  copy: vi.fn(),
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<typeof import('react-native')>('react-native-web')),
  Platform: platform,
  Share: { share: nativeShare },
  Clipboard: { setString: copy },
}));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  platform.OS = 'web';
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(LOCALES)('uses the generic %s alert without retry for unknown failures', (locale) => {
  const t = DICTIONARIES[locale];
  for (const error of [undefined, null, {}, 'raw detail', new Error('raw detail')]) {
    expect(formFailure(error, t, vi.fn())).toEqual({ message: t.error.generic });
  }
});

it('keeps the entire long alert and QR label, then drops an oversized code', () => {
  const message = 'Łódź'.repeat(100);
  const qr = (text: string) => h(QrView, { text, label: message });
  const html = render(
    h(
      'div',
      { style: { width: 320, fontSize: '200%' } },
      h(FormFeedback, { failure: { message }, retryLabel: 'Retry' }),
      qr(message),
    ),
  );
  expect(html).toContain('role="alert"');
  expect(html).toContain('>' + message + '<');
  expect(html).toContain('aria-label="' + message + '"');
  expect(html).toContain('max-width:100%');
  expect(render(qr(message.repeat(10)))).toBe('');
  expect(render(qr('123'))).toContain('<svg');
});

const content = {
  title: 'Salon',
  message: 'Salon https://example.org',
  url: 'https://example.org',
};

it('handles a late browser cancellation after two taps without copying', async () => {
  const pending = Promise.withResolvers<void>();
  const share = vi.fn(() => pending.promise);
  vi.stubGlobal('navigator', { share, clipboard: { writeText: copy } });
  const first = shareSalon(content, shareTools());
  const second = shareSalon(content, shareTools());
  pending.reject({ name: 'AbortError' });
  await expect(Promise.all([first, second])).resolves.toEqual(['cancelled', 'cancelled']);
  expect(share).toHaveBeenCalledTimes(1);
  expect(copy).not.toHaveBeenCalled();
});

it('distinguishes dismissal from an incomplete phone response and allows sharing again', async () => {
  platform.OS = 'ios';
  nativeShare
    .mockResolvedValueOnce({ action: 'dismissedAction' })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ action: 'sharedAction' });
  for (const result of ['cancelled', 'failed', 'shared']) {
    await expect(shareSalon(content, shareTools())).resolves.toBe(result);
  }
  expect(copy).not.toHaveBeenCalled();
});
