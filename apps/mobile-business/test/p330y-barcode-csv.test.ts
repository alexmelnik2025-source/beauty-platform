import { afterEach, expect, it, vi } from 'vitest';
import { matchesProductSearch, parseBarcode } from '../src/barcode';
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

it.each(['01234565', '036000291452', '5901234123457'])(
  'rejects a single changed digit anywhere in %s, including a grouped scan',
  (code) => {
    const group = (value: string) => value.slice(0, 4) + '\u00a0' + value.slice(4) + '\r\n';
    expect(parseBarcode(group(code))).toBe(code);
    for (let i = 0; i < code.length; i++) {
      const changed = code.slice(0, i) + ((Number(code[i]) + 1) % 10) + code.slice(i + 1);
      expect(parseBarcode(group(changed)), changed).toBeUndefined();
    }
  },
);

const name = 'Odżywka "Łąka"; włosy kręcone';

it('allows Polish letters and CSV punctuation in product names only', () => {
  const product = { name, barcode: null };
  expect(matchesProductSearch(product, 'ŻYWKA "ŁĄKA"; WŁOSY')).toBe(true);
  for (const code of ['ŁĄKA', '"01234565"', '0123;4565']) {
    expect(parseBarcode(code), code).toBeUndefined();
  }
});

const body = 'Kod;Nazwa;Cena\r\n01234565;"Odżywka ""Łąka""; włosy kręcone";12,50\r\n';
const file = { fileName: 'Łódź.csv', csv: '\uFEFF' + body };

it('downloads the quoted Polish product row and barcode unchanged as UTF-8 with BOM', async () => {
  platform.OS = 'web';
  vi.useFakeTimers();
  const link = { download: '', click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:products');
  await expect(shareCsv(file, csvTools())).resolves.toBe('downloaded');
  expect(link.download).toBe(file.fileName);
  expect(link.click).toHaveBeenCalledOnce();
  const blob = create.mock.calls[0]![0] as Blob;
  expect(Buffer.from(await blob.arrayBuffer())).toEqual(Buffer.from(file.csv, 'utf8'));
});

it.each(['ios', 'android'])('shares the same quoted row without the BOM on %s', async (os) => {
  platform.OS = os;
  share.mockResolvedValue({ action: 'sharedAction' });
  await expect(shareCsv(file, csvTools())).resolves.toBe('shared');
  expect(share).toHaveBeenCalledExactlyOnceWith({ title: file.fileName, message: body });
});
