import { afterEach, expect, it, vi } from 'vitest';
import { parseBarcode } from '../src/barcode';
import { csvTools } from '../src/screens/csvTools';
import { shareCsv } from '../src/share';

const { platform, share } = vi.hoisted(() => ({ platform: { OS: 'web' }, share: vi.fn() }));
vi.mock('react-native', () => ({ Platform: platform, Share: { share } }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  share.mockReset();
});

it.each(['00123440', '000123456760', '0001234567840'])(
  'requires the zero check digit after normalizing a scan of %s',
  (code) => {
    const prefix = '\uFEFF' + code.slice(0, -1) + '\t';
    expect(parseBarcode(prefix + '0\r\n')).toBe(code);
    for (let digit = 1; digit <= 9; digit++) {
      expect(parseBarcode(prefix + digit + '\r\n')).toBeUndefined();
    }
  },
);

const rows = 'Kod;Opis\r\n\r\n00123440;"Łódź, ""A"";\r\n\r\n\uFEFFB"\r\n';
const file = { fileName: 'products.csv', csv: '\uFEFF' + rows };

it('releases each download URL and retries a failed click with the original CSV bytes', async () => {
  platform.OS = 'web';
  vi.useFakeTimers();
  const first = {
    click: vi.fn(() => {
      throw new Error('Download blocked');
    }),
    remove: vi.fn(),
  };
  const retry = { href: '', click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', {
    createElement: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(retry),
    body: { appendChild: vi.fn() },
  });
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:retry');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const tools = csvTools('Text/CSV; charset=UTF-8');

  await expect(shareCsv({ ...file, csv: '\uFEFF\n\r\n' }, tools)).resolves.toBe('failed');
  expect(create).not.toHaveBeenCalled();
  await expect(shareCsv(file, tools)).resolves.toBe('failed');
  expect(first.remove).toHaveBeenCalledOnce();
  await expect(shareCsv(file, tools)).resolves.toBe('downloaded');
  expect(retry.href).toBe('blob:retry');
  expect(retry.click).toHaveBeenCalledOnce();
  expect(retry.remove).toHaveBeenCalledOnce();
  const blob = create.mock.calls[1]![0] as Blob;
  expect(Buffer.from(await blob.arrayBuffer())).toEqual(Buffer.from(file.csv));
  vi.runAllTimers();
  expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:retry']]);
});

it('keeps a late cancellation separate from a second share and strips only a leading BOM', async () => {
  platform.OS = 'ios';
  const pending = Promise.withResolvers<never>();
  share.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ action: 'sharedAction' });
  const tools = csvTools();
  const first = shareCsv(file, tools);
  const second = { fileName: 'next.csv', csv: 'code,name\n000123456760,"A,B"\n' };
  await expect(shareCsv(second, tools)).resolves.toBe('shared');
  pending.reject({ name: 'AbortError' });
  await expect(first).resolves.toBe('cancelled');
  expect(share.mock.calls).toEqual([
    [{ title: file.fileName, message: rows }],
    [{ title: second.fileName, message: second.csv }],
  ]);
});
