import { formatMoney } from '../common/currency';
import type { Locale } from '../generated/prisma/client';

export function bonusReceipt(
  locale: Locale,
  salon: string,
  earned: number,
  balance: number,
  currency: string,
): string {
  const amount = formatMoney(earned, currency, locale);
  const total = formatMoney(balance, currency, locale);
  return {
    pl: `Dostałeś ${amount} bonusów w ${salon} (razem: ${total}).`,
    en: `You earned ${amount} in bonuses at ${salon}. Your balance is ${total}.`,
    uk: `Вам нараховано ${amount} бонусами в ${salon}. Баланс: ${total}.`,
    ru: `Вы получили ${amount} бонусами в ${salon}. Баланс: ${total}.`,
    sq: `Fituat ${amount} në bonuse te ${salon}. Gjendja juaj është ${total}.`,
    tr: `${salon} salonunda ${amount} bonus kazandınız. Bakiyeniz ${total}.`,
  }[locale];
}
