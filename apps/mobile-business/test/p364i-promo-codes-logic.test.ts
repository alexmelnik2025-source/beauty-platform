import { expect, it } from 'vitest';
import { promoDraft, promoTerms, refreshPromoDraft, type Promo } from '../src/promoCodes';

const saved: Promo = {
  id: 'winter',
  version: 1,
  code: 'WINTER',
  percent: null,
  amountGrosze: 2500,
  status: 'active',
  uses: 1,
  maxUses: null,
  serviceIds: [],
  validUntil: null,
  firstVisitOnly: false,
  oncePerClient: true,
};

it('rejects a saved zero percent even after editing another field', () => {
  const draft = promoDraft({ ...saved, percent: 0, amountGrosze: null });
  expect(promoTerms({ ...draft, maxUses: '2' })).toEqual({ problem: 'badPercent' });
});

it('keeps a local 100% edit when the latest version has expired', () => {
  const local = { ...promoDraft(saved), percent: true, value: '100' };
  const draft = refreshPromoDraft(local, {
    ...saved,
    version: 2,
    status: 'expired',
    validUntil: '2001-12-31',
  });
  expect(draft.current).toMatchObject({ version: 2, status: 'expired' });
  expect(promoTerms(draft)).toMatchObject({
    terms: { percent: 100, amountGrosze: null, validUntil: '2001-12-31' },
  });
});

it('rejects an oversized fixed discount received during refresh without truncating it', () => {
  const draft = refreshPromoDraft(promoDraft(saved), {
    ...saved,
    version: 2,
    amountGrosze: 2_147_483_647,
  });
  expect(promoTerms(draft)).toEqual({ problem: 'badAmount' });
});

it('does not turn a percentage into currency when both units arrive together', () => {
  const draft = promoDraft({ ...saved, percent: 15 });
  expect(promoTerms(draft)).toHaveProperty('problem');
});

it('does not interpret an unknown discount type as a percentage', () => {
  const response = { ...saved, percent: '15', amountGrosze: null };
  expect(promoTerms(promoDraft(response as unknown as Promo))).toEqual({ problem: 'badPercent' });
});

it('clears the stale amount when a refresh omits both discount fields', () => {
  const latest = { id: saved.id, code: saved.code, version: 2 } as Promo;
  const draft = refreshPromoDraft(promoDraft(saved), latest);
  expect(draft.value).toBe('');
  expect(promoTerms(draft)).toEqual({ problem: 'badPercent' });
});
