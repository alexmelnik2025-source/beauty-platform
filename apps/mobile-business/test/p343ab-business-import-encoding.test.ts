import { expect, it } from 'vitest';
import { BusinessApi } from '../src/api';
import { importSelected } from '../src/productImport';

const feedPath = '/v1/organizations/org/locations/loc/shop/integrations/feed';
const products = [
  { key: 'G1', name: 'Grzebień', priceGrosze: 500, stock: 2 },
  { key: 'Ł2', name: 'Żółty', priceGrosze: 750, stock: 1 },
];

function csv(separator: string, bom: boolean) {
  const header = ['SKU', 'Nazwa', 'Cena', 'Stan'].join(separator);
  const first = ['G1', 'Grzebień', '5', '2'].join(separator);
  const last = ['Ł2', 'Żółty', '"7,50"', '1'].join(separator);
  const text = [header, first, '', last, '', ''].join('\r\n');
  if (bom) return new TextEncoder().encode('\uFEFF' + text);

  // Windows-1250 bytes for the Polish characters in these two rows.
  const bytes = new Map([
    ['ń', 0xf1],
    ['Ł', 0xa3],
    ['Ż', 0xaf],
    ['ó', 0xf3],
    ['ł', 0xb3],
  ]);
  return Uint8Array.from(text, (char) => bytes.get(char) ?? char.charCodeAt(0));
}

it.each([
  { encoding: 'UTF-8 BOM', separator: ';' },
  { encoding: 'UTF-8 BOM', separator: ',' },
  { encoding: 'cp1250', separator: ';' },
  { encoding: 'cp1250', separator: ',' },
])('preserves $encoding CSV bytes with "$separator" and blank lines', async (file) => {
  const bytes = csv(file.separator, file.encoding === 'UTF-8 BOM');
  const requests: Request[] = [];
  const store = { get: async () => 'refresh', set: async () => {} };
  const api = new BusinessApi('https://api.test', store, async (url, init) => {
    if (url.endsWith('/auth/refresh')) return Response.json({ accessToken: 'access' });
    requests.push(new Request(url, init));
    // The server parses CSV. Capture the actual upload before returning its preview.
    if (url.endsWith(feedPath)) {
      return Response.json({ feedId: 'csv', format: 'csv', unreadable: 0, products });
    }
    return Response.json({ created: 1, updated: 0, skipped: [] });
  });
  const service = api.productImport('org', 'loc');
  const signal = new AbortController().signal;
  const preview = await service.preview(new Blob([bytes]), 'text/csv', signal);
  const upload = requests[0]!;
  expect(upload.method).toBe('POST');
  expect(upload.headers.get('content-type')).toBe('text/csv');
  expect(new Uint8Array(await upload.arrayBuffer())).toEqual(bytes);
  expect(preview.products.map(({ name }) => name)).toEqual(['Grzebień', 'Żółty']);

  const channels = { inSalonShop: true, online: false };
  const summary = await importSelected(service, preview, new Set(['Ł2']), channels, signal);
  expect(requests).toHaveLength(2);
  const submit = requests[1]!;
  expect(submit.url).toBe('https://api.test' + feedPath + '/csv/import');
  expect(await submit.json()).toEqual({ items: [{ key: 'Ł2', ...channels }] });
  expect(summary).toMatchObject({ loaded: 1, skipped: 0 });
});
