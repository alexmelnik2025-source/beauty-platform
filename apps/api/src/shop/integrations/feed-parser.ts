import { createHash } from 'node:crypto';
import { AppException } from '../../common/app-exception';
import { storable } from '../../common/same-text';
import { cut } from './seller-products';

/**
 * Task Q4 (part 3): reads a seller's product feed — Google Merchant XML (RSS or Atom), Ceneo XML
 * or a CSV table — into plain rows. The feeds are flat and well known, so a small tolerant reader
 * is enough (no XML library): unknown fields are ignored, a row without a name or key is counted
 * as unreadable.
 */

export const MAX_FEED_ROWS = 5000;

function checkProductCount(count: number): void {
  if (count > MAX_FEED_ROWS) {
    throw new AppException(
      413,
      'FEED_TOO_LARGE',
      `Send at most ${MAX_FEED_ROWS} product rows per file`,
    );
  }
}

export type FeedFormat = 'google' | 'ceneo' | 'csv';

export interface FeedRow {
  /** The seller's own id of the product (g:id, Ceneo id, SKU column), unique in the feed. */
  key: string;
  name: string;
  ean: string | null;
  sku: string | null;
  brand: string | null;
  /** In units of the currency (49.99); null = none or unreadable. */
  price: number | null;
  /** There is a price, but it can be read in more than one way: never guess it. */
  priceUnclear?: true;
  /** ISO code when the feed says it ("49.99 PLN"); null = not said. */
  currency: string | null;
  /** Pieces; null = the feed does not say (Google says only in / out of stock → 0 or null). */
  stock: number | null;
  description: string | null;
  imageUrl: string | null;
}

/** A row before its key is checked. */
type RawRow = Omit<FeedRow, 'key'> & { key: string | null };

export interface ParsedFeed {
  format: FeedFormat;
  rows: FeedRow[];
  /** Malformed rows, missing names or keys, and duplicate keys. */
  unreadable: number;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Keep literal markup out of tag searches, including format detection. */
function xmlMarkup(raw: string): string {
  return raw.replace(
    /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)/g,
    (_, literal?: string) => literal?.replaceAll('&', '&amp;').replaceAll('<', '&lt;') ?? '',
  );
}

function xmlText(raw: string): string {
  const out = raw
    .replace(/<[^<>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n =
          code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    });
  return storable(out).trim();
}

const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every `<tag …>inner</tag>` (and `<tag …/>`) at any depth: attributes and inner text. */
function blocks(xml: string, tag: string, products = false): { attrs: string; inner: string }[] {
  const open = new RegExp(`<${escape(tag)}(\\s[^<>]*?)?(/?)>`, 'g');
  const close = new RegExp(`</${escape(tag)}\\s*>`, 'g');
  const found: { attrs: string; inner: string }[] = [];
  // One pass: a file whose tags never close must not be searched to its end for each of them.
  let closed = true;
  for (let start = open.exec(xml); start; start = open.exec(xml)) {
    const [, attrs = '', empty] = start;
    if (products) checkProductCount(found.length + 1);
    if (empty) {
      found.push({ attrs, inner: '' });
      continue;
    }
    if (!closed) continue;
    close.lastIndex = open.lastIndex;
    const end = close.exec(xml);
    closed = end !== null;
    if (!end) continue;
    found.push({ attrs, inner: xml.slice(open.lastIndex, end.index) });
    open.lastIndex = close.lastIndex;
  }
  return found;
}

/** The text of the first of the named child nodes that has some. */
function field(inner: string, ...names: string[]): string | null {
  for (const name of names) {
    for (const b of blocks(inner, name)) {
      const text = xmlText(b.inner);
      if (text) return text;
    }
  }
  return null;
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\s${escape(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(` ${attrs}`);
  const value = m ? xmlText(m[1] ?? m[2] ?? '') : '';
  return value || null;
}

interface Price {
  price: number | null;
  currency: string | null;
  /** There is a price, but it can be read in more than one way (or not at all). */
  unclear?: true;
}

/** Prices are kept as 32-bit integers in grosze; more is a code in the wrong column. */
export const MAX_PRICE = 2 ** 31 / 100 - 1;

/** The most pieces a product can have. */
export const MAX_STOCK = 100_000;

/** Currencies written with a sign instead of the ISO code. */
const SIGNS: [RegExp, string][] = [
  [/zł/i, 'PLN'],
  [/€/, 'EUR'],
  [/£/, 'GBP'],
  [/\$/, 'USD'],
  [/kč/i, 'CZK'],
  [/₴/, 'UAH'],
];

/** "1 299,00", "1,299.00", "49.9900" → the number as JavaScript writes it; null = not sure. */
function plainNumber(text: string): string | null {
  const [, whole = '', separator, decimals = ''] = /^(.*?)(?:([.,])(\d*))?$/s.exec(text) ?? [];
  if (!separator) return /^(\d+|\d{1,3}(\s\d{3})+)$/.test(whole) ? whole.replace(/\s/g, '') : null;
  // "1.299.000": the same sign again and again only groups thousands.
  if (whole.includes(separator)) {
    const groups = separator === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/;
    return groups.test(text) ? text.replace(/[.,]/g, '') : null;
  }
  if (/^\d+$/.test(whole)) {
    // "19.999" is almost 20 in one shop and almost 20 000 in another.
    const ambiguous = decimals.length === 3 && whole.length <= 3 && !/^0+$/.test(whole);
    return ambiguous ? null : `${whole}.${decimals}`;
  }
  return /^\d{1,3}(([.,\s])\d{3})(\2\d{3})*$/.test(whole)
    ? `${whole.replace(/[.,\s]/g, '')}.${decimals}`
    : null;
}

/** "49,99 PLN", "49.99", "1 299,00 zł" → amount and currency (when said). */
export function parsePrice(value: string | null): Price {
  const amounts = value?.match(/\d(?:[\d.,\s]*\d)?/g);
  if (!value || !amounts || /^\s*-/.test(value)) return { price: null, currency: null };
  const text = amounts.length === 1 ? plainNumber(amounts[0]) : null;
  const price = Number(text);
  if (text === null || price > MAX_PRICE) return { price: null, currency: null, unclear: true };
  const currency =
    SIGNS.find(([sign]) => sign.test(value))?.[1] ??
    /(?<!\p{L})[A-Z]{3}(?!\p{L})/u.exec(value.toUpperCase())?.[0] ??
    null;
  return { price, currency };
}

/** What a row keeps of a price. */
const priced = ({ price, currency, unclear }: Price) => ({
  price,
  currency,
  ...(unclear && { priceUnclear: unclear }),
});

/** The sale price when the feed has one, even if unreadable: the regular one would be wrong. */
const saleOr = (sale: Price, regular: Price) =>
  sale.price !== null || sale.unclear ? sale : regular;

/**
 * "3", "1 200", "1.200,00", "10 szt.", "1,5" (whole pieces only) → pieces. null = nothing said:
 * the salon does not count them. Text that is no clear number ("10+", "brak") is 0 (owner,
 * 25.12.2026): better not for sale than sold without counting.
 */
const int = (value: string | null): number | null => {
  const text = value?.trim();
  if (!text) return null;
  const amount = text.replace(/(?<=\d)\s(?=\d{3}(?!\d))/g, '').replace(/(?<=\d)\s*\p{L}+\.?$/u, '');
  const simple = Number(amount.replace(',', '.'));
  const n = Number.isFinite(simple) ? simple : Number(plainNumber(amount) ?? 0);
  return Math.min(MAX_STOCK, Math.max(0, Math.floor(n)));
};

const clean = (value: string | null | undefined): string | null => {
  const v = value?.trim();
  return v ? v : null;
};

function googleRows(xml: string): RawRow[] {
  const items = blocks(xml, 'item', true);
  const list = items.length > 0 ? items : blocks(xml, 'entry', true);
  return list.map(({ inner }) => {
    const sale = parsePrice(field(inner, 'g:sale_price'));
    const regular = parsePrice(field(inner, 'g:price', 'price'));
    const availability = field(inner, 'g:availability')?.toLowerCase().replace(/_/g, ' ') ?? null;
    const sku = clean(field(inner, 'g:mpn'));
    return {
      key: clean(field(inner, 'g:id', 'id')),
      name: field(inner, 'g:title', 'title') ?? '',
      ean: clean(field(inner, 'g:gtin', 'g:ean')),
      sku,
      brand: clean(field(inner, 'g:brand')),
      ...priced(saleOr(sale, regular)),
      stock: availability === 'out of stock' ? 0 : null,
      description: clean(field(inner, 'g:description', 'description', 'summary')),
      imageUrl: clean(field(inner, 'g:image_link')),
    };
  });
}

function ceneoRows(xml: string): RawRow[] {
  return blocks(xml, 'o', true).map(({ attrs, inner }) => {
    const attributes = new Map(
      blocks(inner, 'a').map((a) => [
        (attr(a.attrs, 'name') ?? '').toLowerCase(),
        xmlText(a.inner),
      ]),
    );
    const main = blocks(inner, 'main')[0];
    return {
      key: clean(attr(attrs, 'id')),
      name: field(inner, 'name') ?? '',
      ean: clean(attributes.get('ean') ?? attributes.get('gtin')),
      sku: clean(attributes.get('kod_producenta') ?? attributes.get('sku')),
      brand: clean(attributes.get('producent') ?? attributes.get('marka')),
      ...priced(parsePrice(attr(attrs, 'price'))),
      stock: int(attr(attrs, 'stock')),
      description: clean(field(inner, 'desc')),
      imageUrl: main ? attr(main.attrs, 'url') : null,
    };
  });
}

/** Rows whose quote never closes that are read again; a file with more of them is only damage. */
const MAX_OPEN_QUOTES = 10;

/**
 * RFC 4180 table: quoted fields may hold separators, quotes ("") and new lines. A row where one
 * quote is missing would take the rows after it into its field; only that row is given up (an
 * empty row stands for it, so that it is counted as unreadable).
 */
export function parseCsv(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let openQuotes = 0;
  let start = 0;
  let lineEnd = text.indexOf('\n');
  let swallows: boolean | undefined;
  const next = (from: number) => {
    row = [];
    cell = '';
    quoted = false;
    start = from;
    lineEnd = text.indexOf('\n', from);
    swallows = undefined;
  };
  const complete = (line: string) =>
    rows.length > 0 && line.split(separator).length >= rows[0]!.length;
  /** Before `i` the row has gone on to a next line, though both lines are whole rows already. */
  const swallowed = (i: number) => {
    if (lineEnd < 0 || lineEnd >= i) return false;
    swallows ??=
      complete(text.slice(start, lineEnd)) &&
      complete(text.slice(lineEnd + 1).split('\n', 1)[0] ?? '');
    return swallows;
  };
  for (let i = 0; i <= text.length; i += 1) {
    const ch = text[i];
    if (quoted && ch !== undefined) {
      if (ch !== '"') {
        cell += ch;
        continue;
      }
      if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
        continue;
      }
      quoted = false;
      const after = text[i + 1];
      if (after === separator || after === '\n' || after === undefined || !swallowed(i)) continue;
    } else if (ch === '"' && cell === '') {
      quoted = true;
      continue;
    } else if (ch !== undefined && ch !== separator && ch !== '\n') {
      cell += ch;
      continue;
    } else if (ch === separator) {
      row.push(cell);
      cell = '';
      continue;
    } else if (!quoted || !swallowed(i)) {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      next(i + 1);
      continue;
    } else if ((openQuotes += 1) > MAX_OPEN_QUOTES) {
      for (const line of text.slice(start).split('\n')) if (line.trim()) rows.push([]);
      break;
    }
    rows.push([]);
    i = lineEnd;
    next(i + 1);
  }
  return rows;
}

/** Column names sellers use (Polish and English, any case, spaces/underscores ignored). */
const COLUMNS: Record<Exclude<keyof FeedRow, 'currency' | 'priceUnclear'>, string[]> = {
  key: ['id', 'productid', 'idproduktu'],
  name: ['name', 'nazwa', 'title', 'tytul', 'nazwaproduktu'],
  ean: ['ean', 'gtin', 'kodkreskowy', 'barcode', 'ean13'],
  sku: ['sku', 'symbol', 'kod', 'mpn', 'indeks'],
  brand: ['brand', 'marka', 'producent', 'manufacturer'],
  price: ['price', 'cena', 'cenabrutto', 'pricegross'],
  stock: ['stock', 'quantity', 'ilosc', 'stan', 'stanmagazynowy', 'qty'],
  description: ['description', 'opis'],
  imageUrl: ['image', 'imagelink', 'imageurl', 'zdjecie', 'foto', 'img'],
};

const columnKey = (header: string) =>
  header
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]/g, '');

/** The first of the named columns that has something in this row. */
type Cell = (row: string[], ...columns: string[]) => string | null;

// A cell reference such as =D2 is not a price of 2. Never fall back to a
// regular price when the sale price is a formula either.
const csvPrice = (value: string | null): Price =>
  value?.startsWith('=') ? { price: null, currency: null, unclear: true } : parsePrice(value);

/** Count separators in the first nonblank record, outside quoted column names. */
function csvSeparator(text: string): string {
  const counts = { ';': 0, '\t': 0, ',': 0 };
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else if (quoted || i === start || ';\t,'.includes(text[i - 1]!)) quoted = !quoted;
    } else if (!quoted && ch === '\n') {
      if (text.slice(start, i).trim()) break;
      counts['\t'] = 0;
      start = i + 1;
    } else if (!quoted && (ch === ';' || ch === '\t' || ch === ',')) {
      counts[ch]++;
    }
  }
  return ([';', '\t', ','] as const).reduce((best, sep) =>
    counts[sep] > counts[best] ? sep : best,
  );
}

function csvRows(raw: string): RawRow[] {
  const all = raw.replace(/\r\n?/g, '\n');
  // Excel's own hint in the first line: "sep=;".
  const hint = /^\s*"?sep=([^\n"])"?[;,\t ]*(?:\n|$)/i.exec(all);
  const text = hint ? all.slice(hint[0].length) : all;
  const [header, ...records] = parseCsv(text, hint?.[1] ?? csvSeparator(text));
  if (!header) return [];
  // An unquoted separator (e.g. 49,99 in comma CSV) may shift price and stock.
  // Keep the unreadable marker used for broken quotes. Allow empty trailing cells.
  const body = records.map((row) =>
    row.slice(header.length).some((cell) => cell.trim()) ? [] : row,
  );
  const keys = header.map(columnKey);
  const has = (...names: string[]) => names.some((name) => keys.includes(name));
  const named: Cell = (row, ...columns) => {
    for (const column of columns) {
      const value = clean(row[keys.indexOf(column)]);
      if (value) return value;
    }
    return null;
  };
  if (has('handle', 'urlhandle') && has('title'))
    return shopifyRows(body, named, has('variantinventorytracker', 'inventorytracker'));
  if (has('regularprice') && has('name') && !has(...COLUMNS.price)) return wooRows(body, named);

  const index = (what: keyof typeof COLUMNS) => keys.findIndex((k) => COLUMNS[what].includes(k));
  const at = Object.fromEntries(
    (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).map((k) => [k, index(k)]),
  ) as Record<keyof typeof COLUMNS, number>;
  const cell = (row: string[], what: keyof typeof COLUMNS) =>
    at[what] >= 0 ? clean(row[at[what]]) : null;
  return body.map((row) => {
    const sku = cell(row, 'sku');
    return {
      key: cell(row, 'key') ?? sku ?? cell(row, 'ean'),
      name: cell(row, 'name') ?? '',
      ean: cell(row, 'ean'),
      sku,
      brand: cell(row, 'brand'),
      ...priced(csvPrice(cell(row, 'price'))),
      stock: int(cell(row, 'stock')),
      description: cell(row, 'description'),
      imageUrl: cell(row, 'imageUrl'),
    };
  });
}

/**
 * Shopify's product export, with its older column names ("Variant SKU") and the newer ones
 * ("SKU"). Each variant has a row; only the first row of a product (same handle) has the title,
 * vendor and description. Further pictures have rows with nothing but the handle and the picture.
 */
function shopifyRows(body: string[][], cell: Cell, tracked: boolean): RawRow[] {
  // Shopify writes codes as '590… so that a spreadsheet does not turn them into numbers.
  const code = (...value: Parameters<Cell>) => clean(cell(...value)?.replace(/^'/, ''));
  const handleOf = (row: string[]) => cell(row, 'handle', 'urlhandle');
  const skuOf = (row: string[]) => code(row, 'variantsku', 'sku');
  const eanOf = (row: string[]) =>
    code(row, 'variantbarcode', 'barcode', 'barcodes')?.split(/[,;|]/)[0]?.trim() || null;
  const priceOf = (row: string[]) => cell(row, 'variantprice', 'price');
  const optionsOf = (row: string[]) =>
    ['option1value', 'option2value', 'option3value'].flatMap((column) => cell(row, column) ?? []);

  const products = new Map<string, string[]>();
  for (const row of body) {
    const handle = handleOf(row);
    if (handle && cell(row, 'title') && !products.has(handle)) products.set(handle, row);
  }
  const variants = body.filter(
    (row) =>
      row.length === 0 ||
      cell(row, 'title') ||
      skuOf(row) ||
      eanOf(row) ||
      priceOf(row) ||
      optionsOf(row).length > 0,
  );
  const skuUses = new Map<string, number>();
  for (const row of variants) {
    const sku = skuOf(row);
    if (sku) skuUses.set(sku, (skuUses.get(sku) ?? 0) + 1);
  }

  return variants.map((row) => {
    const handle = handleOf(row);
    const main = (handle && products.get(handle)) || row;
    const title = cell(main, 'title');
    const options = optionsOf(row).filter((value) => value !== 'Default Title');
    const sku = skuOf(row);
    // Shopify allows variants without an SKU, and several with the same one.
    const own = handle ? [handle, ...options].join('/') : null;
    const key = sku && skuUses.get(sku) === 1 ? sku : own;
    return {
      key: key && key.length > 64 ? createHash('sha256').update(key).digest('hex') : key,
      name: title ? [title, ...options].join(' · ') : '',
      ean: eanOf(row),
      sku,
      brand: cell(main, 'vendor'),
      ...priced(csvPrice(priceOf(row))),
      stock:
        // Not counted by Shopify: the quantity there is a meaningless 0.
        tracked && !cell(row, 'variantinventorytracker', 'inventorytracker')
          ? null
          : int(cell(row, 'variantinventoryqty', 'inventoryquantity')),
      description: cell(main, 'bodyhtml', 'description'),
      imageUrl:
        cell(row, 'variantimage', 'variantimageurl') ?? cell(main, 'imagesrc', 'productimageurl'),
    };
  });
}

/**
 * WooCommerce's product export. A "variable" product is only the common part of its "variation"
 * rows, which name it in "Parent" by SKU or as "id:12".
 */
function wooRows(body: string[][], cell: Cell): RawRow[] {
  const types = (row: string[]) =>
    (cell(row, 'type') ?? '').split(',').map((type) => type.trim().toLowerCase());
  const products = new Map<string, string[]>();
  for (const row of body) {
    if (types(row).includes('variation')) continue;
    const id = cell(row, 'id');
    const sku = cell(row, 'sku');
    if (id) products.set(`id:${id}`, row);
    if (sku) products.set(sku, row);
  }
  const parentOf = (row: string[]) =>
    types(row).includes('variation') ? products.get(cell(row, 'parent') ?? '') : undefined;
  const parents = new Set(body.map(parentOf));
  // Lists are joined with commas; a comma inside a value is written as "\,".
  const first = (list: string | null) =>
    clean(list?.split(/(?<!\\),/)[0]?.replace(/\\,/g, ',')) ?? null;
  const today = new Date().toISOString().slice(0, 10);

  return body
    .filter((row) => !parents.has(row))
    .map((row) => {
      const parent = parentOf(row);
      const parentName = parent ? cell(parent, 'name') : null;
      let name = cell(row, 'name') ?? parentName ?? '';
      if (parentName && name === parentName) {
        const options = [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(
          (n) => first(cell(row, `attribute${n}values`)) ?? [],
        );
        name = [name, ...options].join(' · ');
      }
      const stock = cell(row, 'stock');
      return {
        key: cell(row, 'id') ?? cell(row, 'sku') ?? cell(row, 'gtinupceanorisbn'),
        name,
        ean: cell(row, 'gtinupceanorisbn'),
        sku: cell(row, 'sku'),
        brand: cell(row, 'brand', 'brands') ?? (parent ? cell(parent, 'brand', 'brands') : null),
        ...priced(wooPrice(row, cell, today)),
        stock:
          cell(row, 'instock') === '0'
            ? 0
            : int(stock === 'parent' && parent ? cell(parent, 'stock') : stock),
        description:
          cell(row, 'description', 'shortdescription') ??
          (parent ? cell(parent, 'description', 'shortdescription') : null),
        imageUrl: first(cell(row, 'images')) ?? (parent ? first(cell(parent, 'images')) : null),
      };
    });
}

/** The sale price while the sale lasts (both days included), otherwise the regular one. */
function wooPrice(row: string[], cell: Cell, today: string): Price {
  const regular = csvPrice(cell(row, 'regularprice'));
  const sale = csvPrice(cell(row, 'saleprice'));
  if (sale.price === null) return saleOr(sale, regular);
  const from = cell(row, 'datesalepricestarts')?.slice(0, 10);
  const to = cell(row, 'datesalepriceends')?.slice(0, 10);
  for (const day of [from, to])
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day))
      return { price: null, currency: null, unclear: true };
  return (from && today < from) || (to && today > to) ? regular : sale;
}

const withoutBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** Which kind of feed the text is: XML with Ceneo offers, other XML (Google), or a table. */
export function detectFeed(text: string): FeedFormat {
  const head = withoutBom(text).trimStart();
  if (!head.startsWith('<')) return 'csv';
  return /<offers[\s>]/.test(head) && /<o\s/.test(head) ? 'ceneo' : 'google';
}

export function parseFeed(text: string): ParsedFeed {
  const source = storable(withoutBom(text));
  const body = source.trimStart().startsWith('<') ? xmlMarkup(source) : source;
  const format = detectFeed(body);
  const raw =
    format === 'csv' ? csvRows(body) : format === 'ceneo' ? ceneoRows(body) : googleRows(body);
  let products = 0;
  const seen = new Set<string>();
  const rows: FeedRow[] = [];
  let unreadable = 0;
  for (const r of raw) {
    const key = r.key && cut(r.key, 64);
    const name = r.name.trim();
    if (key && name) checkProductCount(++products);
    if (!key || !name || seen.has(key)) {
      unreadable += 1;
      continue;
    }
    seen.add(key);
    rows.push({ ...r, key, name });
  }
  return { format, rows, unreadable };
}
