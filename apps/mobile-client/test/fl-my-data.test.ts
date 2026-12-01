import { expect, it, vi } from 'vitest';
import { saveMyData } from '../src/myData';

vi.mock('react-native', () => ({ Platform: { OS: 'web' }, Share: {} }));

it('releases the download URL and link even when the browser rejects the click', async () => {
  vi.useFakeTimers();
  const error = new Error('Download failed');
  const link = {
    click() {
      throw error;
    },
    remove: vi.fn(),
  };
  vi.stubGlobal('document', { createElement: () => link, body: { append: vi.fn() } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  try {
    await expect(saveMyData('{}', 'data.json', 'Export')).rejects.toBe(error);
    expect(link.remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:export');
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
