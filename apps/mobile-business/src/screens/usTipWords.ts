import { speakAmerican } from '../americanWords';
import type { Locale } from '../api';

/** The tip buttons of a salon in the USA (UsTips.tsx). */
export const usTipWords = {
  pl: { other: 'Inna kwota', none: 'Bez napiwku', tip: 'Napiwek' },
  uk: { other: 'Інша сума', none: 'Без чайових', tip: 'Чайові' },
  ru: { other: 'Другая сумма', none: 'Без чаевых', tip: 'Чаевые' },
  en: { other: 'Other amount', none: 'No tip', tip: 'Tip' },
  lt: { other: 'Kita suma', none: 'Be arbatpinigių', tip: 'Arbatpinigiai' },
  de: { other: 'Anderer Betrag', none: 'Kein Trinkgeld', tip: 'Trinkgeld' },
  fr: { other: 'Autre montant', none: 'Sans pourboire', tip: 'Pourboire' },
  es: { other: 'Otro importe', none: 'Sin propina', tip: 'Propina' },
  it: { other: 'Altro importo', none: 'Senza mancia', tip: 'Mancia' },
  pt: { other: 'Outro valor', none: 'Sem gorjeta', tip: 'Gorjeta' },
  lv: { other: 'Cita summa', none: 'Bez dzeramnaudas', tip: 'Dzeramnauda' },
  et: { other: 'Muu summa', none: 'Jootrahata', tip: 'Jootraha' },
  cs: { other: 'Jiná částka', none: 'Bez spropitného', tip: 'Spropitné' },
  sk: { other: 'Iná suma', none: 'Bez prepitného', tip: 'Prepitné' },
  nl: { other: 'Ander bedrag', none: 'Geen fooi', tip: 'Fooi' },
  ro: { other: 'Altă sumă', none: 'Fără bacșiș', tip: 'Bacșiș' },
  bg: { other: 'Друга сума', none: 'Без бакшиш', tip: 'Бакшиш' },
  hr: { other: 'Drugi iznos', none: 'Bez napojnice', tip: 'Napojnica' },
  sl: { other: 'Drug znesek', none: 'Brez napitnine', tip: 'Napitnina' },
  da: { other: 'Andet beløb', none: 'Ingen drikkepenge', tip: 'Drikkepenge' },
  sv: { other: 'Annat belopp', none: 'Ingen dricks', tip: 'Dricks' },
  fi: { other: 'Muu summa', none: 'Ei juomarahaa', tip: 'Juomaraha' },
  el: { other: 'Άλλο ποσό', none: 'Χωρίς φιλοδώρημα', tip: 'Φιλοδώρημα' },
  hu: { other: 'Más összeg', none: 'Borravaló nélkül', tip: 'Borravaló' },
} satisfies Record<Locale, { other: string; none: string; tip: string }>;

speakAmerican(usTipWords, { es: { other: 'Otra cantidad' } });
