import type { Locale } from '../generated/prisma/client';

export function bonusReceipt(
  locale: Locale,
  salon: string,
  earned: number,
  balance: number,
): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: 'PLN' });
  const amount = format.format(earned / 100);
  const total = format.format(balance / 100);
  return {
    pl: `Dostałeś ${amount} bonusów w ${salon} (razem: ${total}).`,
    en: `You earned ${amount} in bonuses at ${salon}. Your balance is ${total}.`,
    uk: `Вам нараховано ${amount} бонусами в ${salon}. Баланс: ${total}.`,
    ru: `Вы получили ${amount} бонусами в ${salon}. Баланс: ${total}.`,
    sq: `Fituat ${amount} në bonuse te ${salon}. Gjendja juaj është ${total}.`,
    tr: `${salon} salonunda ${amount} bonus kazandınız. Bakiyeniz ${total}.`,
  }[locale];
}
