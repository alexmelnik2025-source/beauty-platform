import { afterEach, expect, it, vi } from 'vitest';
import { marketCardLink, parseDeepLink } from '../src/deepLink';
import { shareTools } from '../src/screens/shareTools';
import { shareMessage, shareSalon } from '../src/share';

vi.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const salon = shareMessage('{name}: {url}', 'Studio', 'https://booking.example/pl/b/studio');

afterEach(() => vi.unstubAllGlobals());

it.each([
  null,
  undefined,
  '',
  '  ',
  'not a link',
  'beauty-client://b/%zz',
  'beauty-client://unknown/b/studio',
  // One part after the salon is a specialist's page (N21), except the salon's own pages.
  'https://booking.example/pl/b/studio/anna/extra',
  'https://booking.example/pl/b/studio/privacy',
  'https://booking.example/unknown?next=/pl/b/studio',
  'exp://localhost:8081/--/market/unknown/' + id,
  'beauty-client://market/products/' + id + '/extra',
])('ignores empty, malformed and unknown routes (%s)', (url) => {
  expect(parseDeepLink(url)).toBeNull();
  expect(marketCardLink(url)).toBeUndefined();
});

it.each(['  ', 'not a link', 'https://', 'https://bad host/b/studio', 'https:///b/studio'])(
  'does not send or copy a malformed booking link (%s)',
  async (url) => {
    const share = vi.fn().mockRejectedValue(new TypeError('Invalid URL'));
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { share, clipboard: { writeText } });
    expect(await shareSalon(shareMessage('{name}: {url}', 'Studio', url), shareTools())).toBe(
      'failed',
    );
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  },
);

it('never clears the clipboard when a link is missing but can copy a voucher as text', async () => {
  const copy = vi.fn();
  const voucher = shareMessage('{name}', 'Gift code ABCD', '');
  expect(await shareSalon(voucher, { copy })).toBe('failed');
  expect(copy).not.toHaveBeenCalled();
  expect(await shareSalon(voucher, { copy }, 'message')).toBe('copied');
  expect(copy).toHaveBeenCalledExactlyOnceWith(voucher.message);
});

it('joins taps until a late cancellation, then retries with a working booking link', async () => {
  let cancel!: () => void;
  const menu = new Promise<void>((_, reject) => {
    cancel = () => reject({ name: 'AbortError' });
  });
  const share = vi.fn().mockReturnValueOnce(menu).mockRejectedValueOnce(new Error('Unavailable'));
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  const tap = () => shareSalon({ ...salon }, shareTools());
  const first = tap();
  const second = tap();
  expect(share).toHaveBeenCalledExactlyOnceWith({
    title: 'Studio',
    text: 'Studio:',
    url: salon.url,
  });
  cancel();
  expect(await Promise.all([first, second])).toEqual(['cancelled', 'cancelled']);
  expect(writeText).not.toHaveBeenCalled();
  expect(await tap()).toBe('copied');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(salon.url);
  expect(parseDeepLink(writeText.mock.calls[0]![0])).toEqual({ slug: 'studio' });
});
