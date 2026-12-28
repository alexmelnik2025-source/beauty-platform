import sharp from 'sharp';
import { MAX_PHOTO_BYTES } from '../scheduling/photos.service';
import { fetchProductImage } from './integrations/product-photos';
import { plainText } from './integrations/seller-products';

const graphemes = new Intl.Segmenter();
const descriptionLimit = 600;
const promotion =
  /^(?:💡|🎁)|darmow[ąa] dostaw[ąaę]|wybierz 100 ml|\+\s*30 zł|dodaj ją do koszyka/iu;

export function catalogDescription(html: string): string | null {
  const text = plainText(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/div>/gi, '\n')
      .replace(/&#(x[\da-f]+|\d+);/gi, (whole, code: string) => {
        const n = code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : Number(code);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      })
      .replace(/&ndash;/g, '–')
      .replace(/&mdash;/g, '—')
      .replace(/&apos;/g, "'"),
    html.length,
  );
  const clean = text
    ?.split('\n')
    .map((line) =>
      line
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^opis\s*:\s*/i, ''),
    )
    .filter((line) => line && !promotion.test(line))
    .join(' ')
    .replace(/ +([.,!?])/g, '$1');
  if (!clean) return null;
  if (clean.length <= descriptionLimit) return clean;
  const start = clean.slice(0, descriptionLimit);
  const end = start.match(/^.*[.!?…](?=\s|$)/u)?.[0];
  if (end) return end;
  const space = start.lastIndexOf(' ');
  // Without a word break, reserve one unit for the ellipsis and keep emoji intact.
  const cut = space >= 0 ? space : graphemes.segment(clean).containing(descriptionLimit - 1)!.index;
  return clean.slice(0, cut) + '…';
}

export async function downloadDescription(handle: string) {
  try {
    const response = await fetch(
      `https://hairgestalt.pl/products/${encodeURIComponent(handle)}.json`,
      {
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = (await response.json()) as { product?: { body_html?: string } };
    return catalogDescription(body.product?.body_html ?? '');
  } catch {
    return null;
  }
}

export async function downloadPhoto(url: string) {
  // Original PNGs can exceed the cabinet upload limit before resizing.
  const source = await fetchProductImage(url, 16 * 1024 * 1024);
  if (!source) throw new Error('Не удалось скачать фото');
  return squarePhoto(source.bytes);
}

export async function squarePhoto(source: Uint8Array) {
  const bytes = await sharp(source, { limitInputPixels: 40_000_000 })
    .autoOrient()
    .flatten({ background: '#fff' })
    .resize(1200, 1200, { fit: 'contain', background: '#fff' })
    .jpeg({ quality: 90 })
    .toBuffer();
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error('Фото после обработки больше 3 МБ');
  return { bytes, type: 'image/jpeg' };
}
