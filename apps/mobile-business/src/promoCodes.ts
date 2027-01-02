import type { AppointmentDetail, Locale, PromoCodeList, PromoTerms } from './api';
import { currencySign, moneyLocale } from './money';
import { amountDigits } from './day';
import { promoWords } from './promoWords';
import { parseTip, tipInput } from './tip';
import { parseValidUntil } from './vouchers';

export type Promo = PromoCodeList[number];
/** The server accepts no larger limit. */
const MAX_USES = 1_000_000;
export function promoDraft(current?: Promo) {
  const percent = current?.amountGrosze == null;
  const discount = percent ? current?.percent : current.amountGrosze;
  // Never reinterpret a percentage as money if the response contains both units.
  let value = '';
  if (discount != null && Number.isSafeInteger(discount) && (percent || current?.percent == null))
    value = percent ? String(discount) : tipInput(discount);
  return {
    current,
    code: current?.code ?? '',
    value,
    percent,
    serviceIds: current?.serviceIds ?? [],
    until: current?.validUntil ?? '',
    firstVisitOnly: current?.firstVisitOnly ?? false,
    // A new code starts as codes always worked: one visit per client.
    oncePerClient: current?.oncePerClient ?? true,
    /** "How many times in total": empty = no limit. */
    maxUses: current?.maxUses ? String(current.maxUses) : '',
  };
}
export type Draft = ReturnType<typeof promoDraft>;
export function promoTerms(
  draft: Draft,
):
  | { terms: PromoTerms }
  | { problem: 'invalid' | 'badPercent' | 'badAmount' | 'badDate' | 'badLimit' } {
  const code = draft.code.normalize('NFC').replace(/\s/gu, '').toUpperCase();
  if (!/^[\p{L}\p{Nd}]{4,20}$/u.test(code)) return { problem: 'invalid' };
  const percent = draft.percent ? Number(draft.value) : null;
  const amountGrosze = draft.percent ? null : parseTip(draft.value);
  if (draft.percent && (!/^\d+$/.test(draft.value) || !percent || percent > 100))
    return { problem: 'badPercent' };
  if (!draft.percent && !amountGrosze) return { problem: 'badAmount' };
  const validUntil = parseValidUntil(draft.until);
  if (validUntil === undefined) return { problem: 'badDate' };
  const limit = draft.maxUses.trim();
  if (limit && (!/^\d{1,7}$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_USES))
    return { problem: 'badLimit' };
  return {
    terms: {
      code,
      percent,
      amountGrosze,
      validUntil,
      serviceIds: draft.serviceIds,
      firstVisitOnly: draft.firstVisitOnly,
      oncePerClient: draft.oncePerClient,
      maxUses: limit ? Number(limit) : null,
    },
  };
}

/** "Użycia: 12" or, when the code has a limit, "Użycia: 12 z 50". */
export function promoUses(promo: Pick<Promo, 'uses' | 'maxUses'>, locale: Locale) {
  const w = promoWords[locale];
  return `${w.uses}: ${promo.uses}` + (promo.maxUses ? ` ${w.of} ${promo.maxUses}` : '');
}

export function promoMoney(grosze: number, currency: string, locale: Locale) {
  const amount = new Intl.NumberFormat(moneyLocale(currency, locale), amountDigits(grosze)).format(
    grosze / 100,
  );
  return amount + ' ' + currencySign(currency);
}

export function promoLine(promo: NonNullable<AppointmentDetail['promoCode']>, locale: Locale) {
  return `${promoWords[locale].code} ${promo.code}: −${promoMoney(promo.discountGrosze, promo.currency, locale)}`;
}

// A PUT sends every field. Keep local edits, but take untouched terms from the new version.
export function refreshPromoDraft(draft: Draft, latest: Promo): Draft {
  const before = promoDraft(draft.current);
  const next = promoDraft(latest);
  if (draft.code !== before.code) next.code = draft.code;
  if (draft.percent !== before.percent || draft.value !== before.value) {
    next.percent = draft.percent;
    next.value = draft.value;
  }
  if (draft.until !== before.until) next.until = draft.until;
  if (draft.maxUses !== before.maxUses) next.maxUses = draft.maxUses;
  if (draft.firstVisitOnly !== before.firstVisitOnly) next.firstVisitOnly = draft.firstVisitOnly;
  if (draft.oncePerClient !== before.oncePerClient) next.oncePerClient = draft.oncePerClient;
  if (
    draft.serviceIds.length !== before.serviceIds.length ||
    draft.serviceIds.some((id) => !before.serviceIds.includes(id))
  )
    next.serviceIds = draft.serviceIds;
  return next;
}
