import { expect, it, vi } from 'vitest';
import type { AuditService } from '../src/common/audit.service';
import type { MembershipContext } from '../src/common/request-context';
import type { PrismaService } from '../src/prisma/prisma.service';
import { SellersService } from '../src/shop/sellers.service';
import { submission } from './seller-fixture';

it.each([
  [{ contactPhone: '+48555123456' }, 'verified'],
  [{ contactEmail: 'shop@example.org' }, 'verified'],
  [{ returnAddress: 'Test 3', returnCountry: 'DE', representative: 'Ada Test' }, 'verified'],
  [{ legalName: 'New Studio' }, 'pending'],
  [{ registrationNumber: '98765' }, 'pending'],
  [{ vatId: 'PL1234567890' }, 'pending'],
  [{ registrationCountry: 'DE' }, 'pending'],
] as const)('saves %j and audits the resulting seller status %s', async (changes, status) => {
  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    seller: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce({ status: 'verified', version: 1, profile: submission })
        .mockResolvedValueOnce({
          locations: [],
          countries: [],
          profile: { ...submission, ...changes, acceptedAt: new Date() },
        }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    country: { findMany: async () => [{ iso2: 'PL' }, { iso2: 'DE' }] },
    sellerProfile: { upsert: vi.fn() },
  };
  const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) };
  const audit = { record: vi.fn() };
  const service = new SellersService(
    db as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  const owner = { role: 'owner', organizationId: 'org' } as MembershipContext;
  await service.submitProfile(owner, 'shop', 'owner', { ...submission, ...changes });
  expect(tx.seller.updateMany).toHaveBeenCalledWith({
    where: { organizationId: 'org', id: 'shop', version: 1, status: 'verified' },
    data: { status, version: { increment: 1 } },
  });
  // The offers leave the Market only together with the approval.
  expect(tx.$executeRaw).toHaveBeenCalledTimes(status === 'verified' ? 0 : 1);
  expect(tx.sellerProfile.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { sellerId: 'shop' },
      update: expect.objectContaining(changes),
    }),
  );
  expect(audit.record).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({ previousStatus: 'verified', status, version: 2 }),
    }),
    tx,
  );
});
