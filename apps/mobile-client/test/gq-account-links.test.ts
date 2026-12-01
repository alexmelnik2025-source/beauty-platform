import { expect, it, vi } from 'vitest';
import { parseDeepLink } from '../src/deepLink';
import { shareSalon } from '../src/share';
import { saveMyData } from '../src/myData';
import { Share } from 'react-native';

vi.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Share: { share: vi.fn() } }));

it('ignores a booking URL containing credentials even on the booking origin', () => {
  expect(parseDeepLink('https://old:profile@booking.example/en/b/studio')).toBeNull();
});

it.each(['native', 'webShare'] as const)(
  'closing %s does not copy the shared message',
  async (tool) => {
    const copy = vi.fn();
    const content = { title: 'Studio', url: 'https://booking.example/s/studio', message: 'Studio' };
    const cancel = vi.fn().mockRejectedValue({ name: 'AbortError' });
    expect(await shareSalon(content, { [tool]: cancel, copy })).toBe('cancelled');
    expect(copy).not.toHaveBeenCalled();
  },
);

it('cancelling a native data export is quiet while an unavailable share sheet reports its error', async () => {
  const share = vi.mocked(Share.share);
  share
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockRejectedValueOnce(new Error('Unavailable'));
  await expect(saveMyData('{}', 'export.json', 'Download')).resolves.toBeUndefined();
  await expect(saveMyData('{}', 'export.json', 'Download')).rejects.toThrow('Unavailable');
});
