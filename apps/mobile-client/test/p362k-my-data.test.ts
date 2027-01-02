import { afterEach, expect, it, vi } from 'vitest';
import { saveMyData } from '../src/myData';

const { Platform, share } = vi.hoisted(() => ({ Platform: { OS: 'ios' }, share: vi.fn() }));
vi.mock('react-native', () => ({ Platform, Share: { share } }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  share.mockReset();
});

const name = 'Łucja-Олена-'.repeat(300) + 'Zoë';
const partial = JSON.stringify({ profile: { name } });
const fileName = name + '.json';

it('shares a partial profile intact and keeps the next empty export free of personal data', async () => {
  Platform.OS = 'ios';
  await saveMyData(partial, fileName, 'Profile');
  await saveMyData('{}', 'empty.json', 'Empty');

  expect(share.mock.calls).toEqual([
    [
      { title: 'Profile', message: partial },
      { subject: fileName, dialogTitle: 'Profile' },
    ],
    [
      { title: 'Empty', message: '{}' },
      { subject: 'empty.json', dialogTitle: 'Empty' },
    ],
  ]);
});

it('preserves the full Unicode download name and profile bytes at browser handoff', async () => {
  Platform.OS = 'web';
  vi.useFakeTimers();
  const link = {
    href: '',
    download: '',
    click: vi.fn((): string => link.download),
    remove: vi.fn(),
  };
  vi.stubGlobal('document', { createElement: () => link, body: { append: vi.fn() } });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:profile');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

  await saveMyData(partial, fileName, 'Profile');

  expect(link.click).toHaveReturnedWith(fileName);
  expect(await (create.mock.calls[0]![0] as Blob).text()).toBe(partial);
});
