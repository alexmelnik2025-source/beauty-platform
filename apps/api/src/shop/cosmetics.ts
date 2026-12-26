import { AppException, forbidden, notFound } from '../common/app-exception';
import type { CosmeticCompliance, CountrySettings, Lot, Prisma } from '../generated/prisma/client';
import { localToday } from '../scheduling/time';
import {
  matchesMarket,
  purchaseMarket,
  requireMatchingMarket,
  requirePurchaseMarket,
} from './country-settings';
import {
  cosmeticResponse,
  submitCosmetic,
  type Review,
  type Submission,
} from './cosmetics.schemas';
import { offerLabels, offerLot } from './stock-lots';

type Tx = Prisma.TransactionClient;
export const complianceConflict = () =>
  new AppException(409, 'COMPLIANCE_REQUIRED', 'Offer or LOT is not approved for this market');
const stale = () => new AppException(409, 'VERSION_CONFLICT', 'Reload the cosmetic dossier');
const date = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

export const offerDetails = {
  lotLabels: true,
  product: {
    select: {
      location: { select: { timezone: true } },
      country: true,
      currency: true,
      barcode: true,
      variantLabel: true,
      catalogProduct: { select: { updatedAt: true, category: true } },
    },
  },
  sellerLocation: { select: { organizationId: true } },
} satisfies Prisma.SellerOfferInclude;
type Offer = Prisma.SellerOfferGetPayload<{ include: typeof offerDetails }>;

function languageError(dossier: Submission['dossier'], market: CountrySettings) {
  const language = market.defaultLanguage;
  if (dossier.mandatory.language !== language) return 'dossier.mandatory.language';
  if (!dossier.packagingLanguages.includes(language)) return 'dossier.packagingLanguages';
}

function usable(lot: Lot, timezone: string, now: Date) {
  const expiry = date(lot.expiresOn);
  return (
    !lot.recalledAt && (expiry ? expiry >= localToday(now.getTime(), timezone) : !!lot.paoMonths)
  );
}

// The catalogue text alone is never evidence. Recheck the approved version, including
// corrections to the barcode/size that might not change a product-specific variant ID.
export function complianceStatus(
  check: CosmeticCompliance,
  lot: Lot,
  offer: Offer,
  market: CountrySettings | null,
  now: Date,
) {
  if (check.status === 'rejected') return 'rejected';
  if (check.validUntil && check.validUntil <= now) return 'expired';
  const product = offer.product;
  const dossier = submitCosmetic.shape.dossier.safeParse(check.dossier);
  if (
    !market ||
    !matchesMarket(product, market) ||
    check.countryCode !== market.countryCode ||
    check.settingsVersion !== market.version ||
    check.sellerId !== offer.sellerId ||
    check.productId !== offer.legacyProductId ||
    check.lotId !== lot.id ||
    lot.variantId !== offer.variantId ||
    check.barcode !== product.barcode ||
    check.variantLabel !== product.variantLabel ||
    check.cardUpdatedAt.getTime() !== product.catalogProduct?.updatedAt.getTime() ||
    !usable(lot, product.location.timezone, now) ||
    !dossier.success ||
    languageError(dossier.data, market)
  )
    return 'invalid';
  if (check.status === 'pending') return 'pending';
  return check.status === 'approved' &&
    check.labelChecked &&
    check.reviewedBy &&
    check.reviewedAt &&
    check.reviewedAt <= now &&
    check.validUntil
    ? 'approved'
    : 'invalid';
}

const include = { lot: true, offer: { include: offerDetails } } as const;
type Check = Prisma.CosmeticComplianceGetPayload<{ include: typeof include }>;

async function response(tx: Tx, check: Check) {
  const { id, lotId, countryCode, version, dossier, settingsVersion, labelChecked, validUntil } =
    check;
  const lot = offerLot(check.lot, offerLabels(check.offer));
  const market = await purchaseMarket(tx, check.offer.locationId);
  return cosmeticResponse.parse({
    id,
    lotId,
    productId: check.productId,
    sellerId: check.sellerId,
    variantId: lot.variantId,
    barcode: check.barcode,
    variantLabel: check.variantLabel,
    country: countryCode,
    version,
    dossier,
    settingsVersion,
    labelChecked,
    validUntil: validUntil?.toISOString() ?? null,
    manufacturer: lot.manufacturer,
    lotCode: lot.code,
    expiresOn: date(lot.expiresOn),
    paoMonths: lot.paoMonths,
    status: complianceStatus(check, lot, check.offer, market, new Date()),
  });
}

export async function readCompliance(tx: Tx, where: Prisma.CosmeticComplianceWhereInput) {
  const check = await tx.cosmeticCompliance.findFirst({ where, include });
  if (!check || check.sellerId !== check.offer.sellerId) throw notFound('Dossier');
  return response(tx, check);
}

export async function submitCompliance(
  tx: Tx,
  organizationId: string,
  sellerId: string,
  productId: string,
  submittedBy: string,
  input: Submission,
) {
  const { lotId, country: countryCode, dossier, version } = input;
  await tx.$queryRaw`SELECT p.id FROM product p JOIN seller_offer o ON o.legacy_product_id=p.id
    JOIN seller s ON s.id=o.seller_id WHERE p.id=${productId}::uuid AND s.id=${sellerId}::uuid
    AND s.organization_id=${organizationId}::uuid FOR UPDATE OF p, o`;
  const offer = await tx.sellerOffer.findFirst({
    where: { legacyProductId: productId, sellerId, sellerLocation: { organizationId } },
    include: offerDetails,
  });
  if (!offer?.variantId || !offer.product.catalogProduct) throw notFound('Offer');
  const lot = await tx.lot.findFirst({
    where: {
      id: lotId,
      variantId: offer.variantId,
      balances: { some: { productId, warehouseId: offer.locationId, quantity: { gt: 0 } } },
    },
  });
  if (!lot) throw notFound('LOT');
  const market = await requirePurchaseMarket(tx, offer.locationId);
  requireMatchingMarket(offer.product, market);
  if (
    market.countryCode !== countryCode ||
    !usable(offerLot(lot, offerLabels(offer)), offer.product.location.timezone, new Date())
  )
    throw complianceConflict();
  const path = languageError(dossier, market);
  if (path) {
    const message = 'Required market language: ' + market.defaultLanguage;
    throw new AppException(400, 'VALIDATION_ERROR', message, [{ path, message }]);
  }
  const key = { sellerId, productId, lotId, countryCode };
  const where = { productId_sellerId_lotId_countryCode: key };
  const current = await tx.cosmeticCompliance.findUnique({ where });
  if ((current?.version ?? 0) !== version) throw stale();
  const data = {
    dossier,
    submittedBy,
    settingsVersion: market.version,
    barcode: offer.product.barcode,
    variantLabel: offer.product.variantLabel,
    cardUpdatedAt: offer.product.catalogProduct.updatedAt,
  };
  const check = await tx.cosmeticCompliance.upsert({
    where,
    create: { ...key, ...data },
    update: {
      ...data,
      version: { increment: 1 },
      submittedAt: new Date(),
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      labelChecked: false,
      validUntil: null,
    },
    include,
  });
  return response(tx, check);
}

export async function reviewCompliance(tx: Tx, id: string, reviewedBy: string, input: Review) {
  // Serialize publication and withdrawal with submission, reservation and dispatch.
  await tx.$queryRaw`SELECT p.id FROM product p JOIN cosmetic_compliance c ON c.product_id=p.id
    WHERE c.id=${id}::uuid FOR UPDATE OF p`;
  const check = await tx.cosmeticCompliance.findUnique({ where: { id }, include });
  if (!check) throw notFound('Dossier');
  const { organizationId } = check.offer.sellerLocation;
  if (
    reviewedBy === check.submittedBy ||
    (await tx.membership.findFirst({
      where: { organizationId, userId: reviewedBy, status: 'active' },
    }))
  )
    throw forbidden();
  if (check.version !== input.version) throw stale();
  const validUntil = input.status === 'approved' ? new Date(input.validUntil) : null;
  const reviewedAt = new Date();
  if (validUntil && (validUntil <= reviewedAt || (await response(tx, check)).status !== 'pending'))
    throw complianceConflict();
  const updated = await tx.cosmeticCompliance.update({
    where: { id },
    data: {
      status: input.status,
      reviewedBy,
      reviewedAt,
      validUntil,
      labelChecked: input.status === 'approved',
      version: { increment: 1 },
    },
    include,
  });
  await tx.auditLog.create({
    data: {
      organizationId,
      actorUserId: reviewedBy,
      action: 'cosmetic.reviewed',
      entityType: 'cosmetic_compliance',
      entityId: id,
      metadata: { ...input },
    },
  });
  return response(tx, updated);
}
