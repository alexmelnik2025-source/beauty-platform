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
    lt: `Salone ${salon} gavote ${amount} bonusų. Iš viso turite ${total}.`,
    de: `Sie haben bei ${salon} ${amount} Bonusguthaben erhalten. Ihr Guthaben: ${total}.`,
    fr: `Vous avez reçu ${amount} de bonus chez ${salon}. Votre solde est de ${total}.`,
    es: `Ha recibido ${amount} de bonus en ${salon}. Su saldo es de ${total}.`,
    it: `Ha ricevuto ${amount} di bonus presso ${salon}. Il Suo saldo è di ${total}.`,
    pt: `Recebeu ${amount} de bónus em ${salon}. O seu saldo é de ${total}.`,
    lv: `Jūs saņēmāt bonusus salonā ${salon}: ${amount}. Kopā: ${total}.`,
    et: `Salong ${salon}: saite boonuseid ${amount}. Teie jääk on ${total}.`,
    cs: `Získali jste bonusy: ${amount} (${salon}). Celkem máte: ${total}.`,
    sk: `V salóne ${salon} ste získali bonusy: ${amount} (spolu: ${total}).`,
    nl: `Je hebt ${amount} bonus gekregen bij ${salon}. Je saldo: ${total}.`,
    ro: `Ați primit bonusuri de ${amount} la ${salon}. Soldul dvs.: ${total}.`,
    bg: `Получихте ${amount} в бонуси от ${salon} (общо: ${total}).`,
    hr: `${salon}: dobili ste ${amount} u bonusima (ukupno: ${total}).`,
    sl: `${salon}: prejeli ste bonuse: ${amount}. Vaše stanje: ${total}.`,
    da: `Du har optjent ${amount} i bonus hos ${salon}. Din saldo er ${total}.`,
    sv: `Du har fått ${amount} i bonus hos ${salon} (totalt: ${total}).`,
    fi: `Sait ${amount} bonusta, salonki ${salon} (yhteensä: ${total}).`,
    el: `Κερδίσατε μπόνους: ${amount} (${salon}). Σύνολο: ${total}.`,
    hu: `${amount} bónuszt kapott itt: ${salon}. Egyenlege: ${total}.`,
  }[locale];
}
