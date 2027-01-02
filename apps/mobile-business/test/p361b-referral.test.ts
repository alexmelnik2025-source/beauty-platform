import { expect, it } from 'vitest';
import type { ReferralSettings } from '../src/api';
import { referralDraft, referralTerms } from '../src/referral';

const settings: ReferralSettings = {
  version: 1,
  enabled: true,
  friendPercent: 12,
  rewardGrosze: 1250,
  loyaltyEnabled: true,
  currency: 'PLN',
  friendsCame: 3,
  bonusesGivenGrosze: 3750,
};

it('edits terms without an invitation link and excludes visit totals from the update', () => {
  const draft = referralDraft(settings);
  expect(referralTerms({ ...draft, rewardText: '15,01' })).toStrictEqual({
    terms: { enabled: true, friendPercent: 12, rewardGrosze: 1501 },
  });
});

it('uses the latest terms even when successive responses carry the same extra code', () => {
  // A personal code is not part of the salon settings contract.
  const first = { ...settings, code: 'FRIEND' };
  const next = { ...first, version: 2, friendPercent: 15, rewardGrosze: 2000 };
  const previous = referralDraft(first);
  const current = referralDraft(next);
  expect(current).toStrictEqual({
    enabled: true,
    percent: 15,
    percentText: '',
    reward: 2000,
    rewardText: '',
  });
  expect(referralTerms(current)).toStrictEqual({
    terms: { enabled: true, friendPercent: 15, rewardGrosze: 2000 },
  });
  expect(referralTerms(previous)).toStrictEqual({
    terms: { enabled: true, friendPercent: 12, rewardGrosze: 1250 },
  });
});
