import { afterEach, expect, it, vi } from 'vitest';
import { parseBarcode } from '../src/barcode';
import { csvTools } from '../src/screens/csvTools';
import { shareCsv } from '../src/share';

const { platform, share } = vi.hoisted(() => ({ platform: { OS: 'web' }, share: vi.fn() }));
vi.mock('react-native', () => ({ Platform: platform, Share: { share } }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  share.mockReset();
});

const fileName = 'products.csv';

it.each([';', ','])(
  'preserves quoted fields and blank lines with delimiter %s',
  async (separator) => {
    const body = [
      ['name', 'note', 'price'].join(separator),
      '',
      ['"A; B, ""C"""', '"first\r\n\r\nlast"', '"12,50"'].join(separator),
      ['""', '', ''].join(separator),
      '',
    ].join('\r\n');
    const file = { fileName, csv: '\uFEFF' + body };

    platform.OS = 'web';
    vi.useFakeTimers();
    const link = { click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:products');
    await expect(shareCsv(file, csvTools())).resolves.toBe('downloaded');
    const blob = create.mock.calls[0]![0] as Blob;
    expect(Buffer.from(await blob.arrayBuffer())).toEqual(Buffer.from(file.csv));

    platform.OS = 'android';
    share.mockResolvedValue({ action: 'sharedAction' });
    await expect(shareCsv(file, csvTools())).resolves.toBe('shared');
    expect(share).toHaveBeenCalledExactlyOnceWith({ title: fileName, message: body });
  },
);

it.each(['web', 'ios'])('rejects a BOM followed only by blank lines on %s', async (os) => {
  platform.OS = os;
  const createElement = vi.fn();
  vi.stubGlobal('document', { createElement });
  const file = { fileName, csv: '\uFEFF\r\n \t\r\n\n' };
  await expect(shareCsv(file, csvTools())).resolves.toBe('failed');
  expect(createElement).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
});

it.each(['12345670', '01234565', '1234567890180', '4006381333931'])(
  'accepts only the correct final digit for EAN %s',
  (ean) => {
    const prefix = ean.slice(0, -1);
    for (let digit = 0; digit <= 9; digit++) {
      const scan = prefix + digit;
      expect(parseBarcode(scan), scan).toBe(scan === ean ? ean : undefined);
    }
  },
);
