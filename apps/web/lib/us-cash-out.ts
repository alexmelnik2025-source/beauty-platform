import type { Locale } from './i18n/languages';

/** The rest of a US gift card given in cash, in the card's history (the salon app's words). */
const words: Partial<Record<Locale, { paidOut: string; undo: string; undoAsk: string }>> & {
  en: { paidOut: string; undo: string; undoAsk: string };
} = {
  pl: {
    paidOut: 'Reszta wypłacona gotówką',
    undo: 'Cofnij wypłatę',
    undoAsk: 'Cofnąć wypłatę {amount}? Włóż pieniądze z powrotem do kasy.',
  },
  uk: {
    paidOut: 'Залишок видано готівкою',
    undo: 'Скасувати видачу',
    undoAsk: 'Скасувати видачу {amount}? Покладіть гроші назад у касу.',
  },
  ru: {
    paidOut: 'Остаток выдан деньгами',
    undo: 'Отменить выдачу',
    undoAsk: 'Отменить выдачу {amount}? Положите деньги обратно в кассу.',
  },
  en: {
    paidOut: 'Balance paid out in cash',
    undo: 'Undo payout',
    undoAsk: 'Undo the payout of {amount}? Put the money back in the till.',
  },
};

/** The salon cabinet speaks four languages. */
export const cashOutWords = (locale: Locale) => words[locale] ?? words.en;
