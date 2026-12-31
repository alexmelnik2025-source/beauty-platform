import type { Locale, ReferralSettings } from './api';
import { promoMoney } from './promoCodes';
import { parseTip, tipInput } from './tip';

/**
 * "Refer a friend" (owner 26.12.2026): one switch and two numbers. The chips cover the usual
 * choices; "other" opens a field for the salon's own number.
 */
export const FRIEND_PERCENTS = [10, 15, 20] as const;
export const REWARD_AMOUNTS = [1000, 2000, 3000] as const;

export type ReferralDraft = {
  enabled: boolean;
  /** A chip's value, or "other" with what is typed in the field. */
  percent: number | 'other';
  percentText: string;
  reward: number | 'other';
  rewardText: string;
};

function validReward(grosze: number | null): grosze is number {
  return grosze !== null && Number.isInteger(grosze) && grosze >= 1 && grosze <= 10_000_000;
}

export function referralDraft(
  settings: Pick<ReferralSettings, 'enabled' | 'friendPercent' | 'rewardGrosze'>,
): ReferralDraft {
  const percent = (FRIEND_PERCENTS as readonly number[]).includes(settings.friendPercent);
  const reward = (REWARD_AMOUNTS as readonly number[]).includes(settings.rewardGrosze);
  return {
    enabled: settings.enabled,
    percent: percent ? settings.friendPercent : 'other',
    percentText:
      percent || !Number.isFinite(settings.friendPercent) ? '' : String(settings.friendPercent),
    reward: reward ? settings.rewardGrosze : 'other',
    rewardText:
      reward || !validReward(settings.rewardGrosze) ? '' : tipInput(settings.rewardGrosze),
  };
}

export type ReferralProblem = 'badPercent' | 'badReward';

/** What is sent to the server, or which field to correct. */
export function referralTerms(
  draft: ReferralDraft,
):
  | { terms: { enabled: boolean; friendPercent: number; rewardGrosze: number } }
  | { problem: ReferralProblem } {
  const typed = draft.percentText.trim();
  const friendPercent = draft.percent === 'other' ? Number(typed) : draft.percent;
  if (draft.percent === 'other' && !/^\d{1,3}$/.test(typed)) return { problem: 'badPercent' };
  if (!Number.isInteger(friendPercent) || friendPercent < 1 || friendPercent > 100)
    return { problem: 'badPercent' };
  const rewardGrosze = draft.reward === 'other' ? parseTip(draft.rewardText) : draft.reward;
  if (!validReward(rewardGrosze)) return { problem: 'badReward' };
  return { terms: { enabled: draft.enabled, friendPercent, rewardGrosze } };
}

/** "20 zł" on a chip and in the counter. */
export const referralMoney = (grosze: number, currency: string, locale: Locale) =>
  Number.isSafeInteger(grosze) && grosze >= 0 && typeof currency === 'string' && currency.trim()
    ? promoMoney(grosze, currency.trim(), locale)
    : '—';
