import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;
export function validGtin(code: string) {
  return (
    /^(?:\d{8}|\d{12,14})$/.test(code) &&
    !/^0+$/.test(code) &&
    [...code].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 ===
      0
  );
}

// A UPC-A can be scanned as a zero-prefixed EAN-13. Keep the catalogue spelling
// for the offer so the A07 variant key and its LOTs stay the same.
export function gtinCodes(code: string) {
  const padded = code.padStart(14, '0');
  return [8, 12, 13, 14]
    .filter((n) => /^0*$/.test(padded.slice(0, -n)))
    .map((n) => padded.slice(-n));
}

export async function eanCards(tx: Tx, code: string) {
  const codes = gtinCodes(code);
  const cards = await tx.catalogProduct.findMany({
    where: { OR: [{ ean: { in: codes } }, { variantCodes: { hasSome: codes } }] },
    take: 2,
  });
  return cards.map((c) => ({
    ...c,
    matchedEan: c.variantCodes.find((v) => codes.includes(v)) ?? c.ean!,
  }));
}

/** The card of each code of a list, whatever zeros the code starts with (see `eanCards`). */
export async function cardIdsByEan(db: Tx, eans: (string | null)[]) {
  const codes = [...new Set(eans.flatMap((ean) => (ean ? gtinCodes(ean) : [])))];
  const select = { id: true, ean: true, variantCodes: true };
  const [own, variants] = await Promise.all([
    db.catalogProduct.findMany({ where: { ean: { in: codes } }, select }),
    db.catalogProduct.findMany({ where: { variantCodes: { hasSome: codes } }, select }),
  ]);
  const byCode = new Map<string, string>();
  for (const card of [...variants, ...own])
    for (const code of [...card.variantCodes, ...(card.ean ? [card.ean] : [])])
      byCode.set(code, card.id);
  return (ean: string | null) => {
    const code = ean && gtinCodes(ean).find((c) => byCode.has(c));
    return (code && byCode.get(code)) || null;
  };
}

interface Identity {
  name: string;
  volume?: string | null;
  ingredients?: string | null;
  description?: string | null;
}
const size = /(\d+(?:[.,]\d+)?)\s*(ml|kg|g|l|мл|кг|г|л)(?!\p{L})/iu;
function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[\s·,;–—-]+/g, ' ')
    .trim();
}
function identity(input: Identity) {
  const quantity = input.volume?.match(size) ?? input.name.match(size);
  const unit = quantity?.[2]?.toLowerCase();
  const amount = quantity ? Number(quantity[1]!.replace(',', '.')) : null;
  const volume =
    unit && amount !== null
      ? String(amount * (['kg', 'l', 'кг', 'л'].includes(unit) ? 1000 : 1)) +
        (/[gг]/.test(unit) ? 'g' : 'ml')
      : null;
  const ingredients =
    input.ingredients ||
    input.description?.match(/(?:inci|ingredients|skład|состав)\s*:\s*([^\n]+)/iu)?.[1];
  return {
    name: normalize(input.name.replace(size, '')),
    volume,
    ingredients: ingredients ? normalize(ingredients) : null,
  };
}

export type ReviewReason =
  'volume' | 'ingredients' | 'name' | 'ambiguous' | 'different_card' | 'unknown';
type Card = Awaited<ReturnType<typeof eanCards>>[number];

async function lastIdentity(tx: Tx, id: string, ean: string) {
  const last = await tx.auditLog.findFirst({
    where: {
      entityId: id,
      action: 'catalog.identity',
      metadata: { path: ['ean'], equals: ean },
    },
    orderBy: { id: 'desc' },
    select: { metadata: true },
  });
  return last?.metadata as ReturnType<typeof identity> | undefined;
}

export async function conflictReason(
  tx: Tx,
  matches: Card[],
  input: Identity,
  expectedCardId?: string | null,
): Promise<ReviewReason | null> {
  const card = matches[0];
  if (matches.length > 1) return 'ambiguous';
  if (expectedCardId && card?.id !== expectedCardId) return 'different_card';
  if (!card) return null;
  const ean = card.matchedEan;
  const known = await lastIdentity(tx, card.id, ean);
  const variant =
    card.variantCodes.includes(ean) &&
    (await tx.product.findFirst({
      where: {
        catalogProductId: card.id,
        barcode: ean,
        variantLabel: { not: null },
        status: 'active',
      },
      select: { variantLabel: true },
    }));
  const current = identity({ ...card, volume: variant ? variant.variantLabel : null });
  const next = identity(input);
  // An explicit capacity must agree with the package printed in the name too.
  if (
    input.volume &&
    size.test(input.name) &&
    identity({ name: input.name }).volume !== next.volume
  )
    return 'volume';
  for (const key of ['volume', 'ingredients', 'name'] as const) {
    const expected = current[key] || known?.[key];
    if (expected && next[key] && expected !== next[key]) return key;
  }
  return null;
}

export async function rememberEan(tx: Tx, id: string, ean: string, input: Identity) {
  const previous = await lastIdentity(tx, id, ean);
  const next = identity(input);
  // A sparse file must not erase the last known formulation or capacity.
  next.ingredients ??= previous?.ingredients ?? null;
  next.volume ??= previous?.volume ?? null;
  if (
    previous &&
    next.name === previous.name &&
    next.ingredients === previous.ingredients &&
    next.volume === previous.volume
  )
    return;
  await tx.auditLog.create({
    data: {
      entityType: 'catalog_product',
      entityId: id,
      action: 'catalog.identity',
      metadata: { ean, ...next },
    },
  });
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export async function requestReview(
  tx: Tx,
  locationId: string,
  userId: string | null,
  code: string,
  reason: ReviewReason,
  matches: Card[],
  input: Prisma.InputJsonObject & { name: string },
  dryRun = false,
): Promise<ReviewStatus> {
  const card = reason === 'name' ? matches[0] : undefined;
  const ean = card?.matchedEan ?? code;
  const evidence = { ...input, cards: matches.map((c) => c.id), cardName: card?.name };
  const metadata = { locationId, ean, reason, status: 'pending', evidence };
  if (!dryRun)
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${locationId + ean}, 0))::text`;

  if (card) {
    // A name decision applies only to this location, code, card and pair of names.
    // Every save still runs the independent size, formulation and permission checks.
    const [prior] = await tx.$queryRaw<{ status: ReviewStatus }[]>`
      SELECT status FROM catalog_request
      WHERE location_id = ${locationId} AND reason = 'name' AND ean = ${ean}
        AND evidence->'cards'->>0 = ${card.id} AND evidence->>'name' = ${input.name}
        AND COALESCE(evidence->>'cardName', ${card.name}) = ${card.name}
      ORDER BY created_at DESC LIMIT 1`;
    if (prior) return prior.status;
  } else if (!dryRun) {
    const prior = await tx.auditLog.findFirst({
      where: { action: 'catalog.review', metadata: { equals: metadata } },
      select: { id: true },
    });
    if (prior) return 'pending';
  }
  if (!dryRun)
    await tx.auditLog.create({
      data: {
        entityType: 'catalog_request',
        entityId: randomUUID(),
        actorUserId: userId,
        action: 'catalog.review',
        metadata,
      },
    });
  return 'pending';
}
