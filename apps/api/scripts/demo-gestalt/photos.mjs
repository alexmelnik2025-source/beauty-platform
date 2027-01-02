import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import {
  MAX_PHOTO_BYTES,
  detectImageType,
  preparePhoto,
} from '../../dist/scheduling/photos.service.js';

const cdn = 'https://d375139ucebi94.cloudfront.net/region2/pl/224410/';
const pictures = {
  salon:
    'biz_photo/73393760141e4ad59f46c93f90a62a-gestalt-barbershop-biz-photo-1ba33f7c1c0942df90b66924e9a64a-booksy.jpeg?size=640x427',
  Ilian: 'resource_photos/e8fdbb15a58341b586291201ecde5002.jpeg',
  Alexandr: 'resource_photos/419df6b43326482e8e5cb019190c3500.jpeg',
  Ilya: 'resource_photos/e728d59299d64097aab25c3467826c95.jpeg',
  Nazar:
    'resource_photos/9006e3c8673143b69f8f3434060a19-gestalt-barbershop-nazar-be6601cb28464852b94bb783aedc21-booksy.jpeg',
};

async function picture(name, offline) {
  if (!offline) {
    try {
      const res = await globalThis.fetch(cdn + pictures[name], {
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(3000),
      });
      if (res.ok && res.headers.get('content-type')?.startsWith('image/jpeg')) {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length <= MAX_PHOTO_BYTES && detectImageType(bytes) === 'image/jpeg')
          return { bytes, source: 'Booksy' };
      }
    } catch {
      // The public image host is unavailable on some local networks.
    }
  }
  return {
    bytes: await readFile(new URL('./images/' + name + '.jpg', import.meta.url)),
    source: 'demo',
  };
}

export async function uploadPhotos(db, origin, mail, salon, offline) {
  const { slug, organizationId, locationId, email, staff } = salon;
  const root = '/v1/organizations/' + organizationId + '/locations/' + locationId;
  async function call(path, options) {
    const res = await globalThis.fetch(origin + path, { ...options, redirect: 'error' });
    if (!res.ok) throw new Error('Demo API ' + path + ' returned HTTP ' + res.status);
    return res;
  }
  function auth(path, data) {
    return call('/v1/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  }
  return db.$transaction(
    async (tx) => {
      // Separate from the seed transaction: the HTTP handlers must see the committed salon.
      // Retry an interrupted upload without adding a second gallery entry.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${slug}))`;
      const results = {};
      let token;
      const subjects = [
        { name: 'salon', staffId: null },
        ...staff.map((s) => ({ name: s.displayName, staffId: s.id })),
      ];
      for (const { name, staffId } of subjects) {
        if (!Object.hasOwn(pictures, name)) continue;
        const saved = await tx.photo.findFirst({
          where: { locationId, staffId, catalogProductId: null },
          select: { id: true },
        });
        if (saved) {
          results[name] = 'already uploaded';
          continue;
        }
        if (!token) {
          await auth('code', { email });
          const code = /Kod: (\d{6})/.exec(mail.lastTo(email)?.text ?? '')?.[1];
          if (!code) throw new Error('Missing local demo sign-in code.');
          const login = await auth('code/verify', { email, code, clientType: 'mobile' });
          token = (await login.json()).accessToken;
        }
        const { bytes, source } = await picture(name, offline);
        const path = staffId ? root + '/staff/' + staffId + '/photo' : root + '/photos';
        const uploaded = await call(path, {
          method: staffId ? 'PUT' : 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/jpeg' },
          body: bytes,
        });
        const { id } = await uploaded.json();
        // The server keeps a picture without its metadata (N86), at most 1600 px wide or high.
        const stored = await preparePhoto({ bytes, type: 'image/jpeg' }, { side: 1600 });
        const publicFile = await call('/v1/public/photos/' + id);
        if (
          publicFile.headers.get('content-type') !== 'image/jpeg' ||
          !stored.bytes.equals(Buffer.from(await publicFile.arrayBuffer()))
        )
          throw new Error('Uploaded image did not round-trip for ' + name);
        results[name] = source;
      }
      return results;
    },
    { timeout: 60_000 },
  );
}
