import type { Prisma } from '../generated/prisma/client';
import { AppException, notFound } from '../common/app-exception';
import { eanCards, type ReviewStatus } from './catalog-ean';

type Tx = Prisma.TransactionClient;

export function pendingNames(tx: Tx) {
  return tx.$queryRaw<
    { id: string; location: string; ean: string; name: string; cardName: string }[]
  >`
    SELECT r.id, l.name AS location, r.ean, r.evidence->>'name' AS name,
           COALESCE(r.evidence->>'cardName', c.name) AS "cardName"
    FROM catalog_request r
    JOIN location l ON l.id = r.location_id::uuid
    JOIN catalog_product c ON c.id = (r.evidence->'cards'->>0)::uuid
    WHERE r.reason = 'name' AND r.status = 'pending'
    ORDER BY r.created_at, r.id`;
}

export async function decideName(
  tx: Tx,
  id: string,
  userId: string,
  status: Exclude<ReviewStatus, 'pending'>,
) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}::uuid::text, 0))::text`;
  const [row] = await tx.$queryRaw<
    {
      locationId: string;
      ean: string;
      status: ReviewStatus;
      evidence: Prisma.InputJsonObject & { cards: string[]; cardName?: string };
    }[]
  >`
    SELECT location_id AS "locationId", ean, status, evidence
    FROM catalog_request WHERE id = ${id}::uuid AND reason = 'name'`;
  if (!row) throw notFound('Catalog request');
  if (row.status === status) return { status };
  const conflict = () => new AppException(409, 'VERSION_CONFLICT', 'Reload the catalogue requests');
  if (row.status !== 'pending') throw conflict();
  const { locationId, ean, evidence } = row;
  if (status === 'approved') {
    const cards = await eanCards(tx, ean);
    const card = cards[0];
    if (
      !card ||
      cards.length !== 1 ||
      card.id !== evidence.cards[0] ||
      (evidence.cardName && evidence.cardName !== card.name)
    )
      throw conflict();
    evidence.cardName = card.name;
  }
  // Append the decision without overwriting the original submission or its author.
  await tx.auditLog.create({
    data: {
      entityType: 'catalog_request',
      entityId: id,
      actorUserId: userId,
      action: 'catalog.review',
      metadata: { locationId, ean, reason: 'name', status, evidence },
    },
  });
  return { status };
}
