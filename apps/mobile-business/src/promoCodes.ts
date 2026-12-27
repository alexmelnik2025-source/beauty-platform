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
  return {
    current,
    code: current?.code ?? '',
    value: current?.percent ? String(current.percent) : tipInput(current?.amountGrosze ?? 0),
    percent: !current?.amountGrosze,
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
