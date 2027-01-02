/**
 * Task 238: the till of a period as a CSV file for the salon's accountant — a cash journal.
 * One line for every cash put into or taken out of the till (task 236) and one for every
 * "Zamknij kasę" (task 232), oldest first. Same file format as the visits CSV (task 30):
 * UTF-8 with a byte order mark, ";" between the columns, a decimal comma (point for en).
 * Task 553: the last column of a close is what that day brought not in cash ("Bez gotówki").
 */

import { amount, cell, type CsvLocale } from './visits-csv';

export type TillCsvKind = 'in' | 'out' | 'close';

export interface TillCsvLine {
  /** The till day (the salon's own date). */
  date: string;
  /** When it was noted, salon time ("HH:MM"). */
  time: string;
  kind: TillCsvKind;
  /** The cash put in or taken out; for a close — the cash counted. */
  amountGrosze: number;
  /** Close only: what should have been in the till when it was counted. */
  expectedGrosze: number | null;
  note: string | null;
  by: string;
  /**
   * Task 553, close only: what the day brought not in cash (card, BLIK, transfer, other — visits
   * and gift vouchers sold, task 552) when the file was made — to check with the terminal.
   */
  nonCashGrosze: number | null;
}

interface TillCsvTexts {
  header: [
    date: string,
    time: string,
    kind: string,
    amount: string,
    expected: string,
    difference: string,
    note: string,
    by: string,
    nonCash: string,
  ];
  kind: Record<TillCsvKind, string>;
}

export const voucherRefundNote: Record<CsvLocale, string> = {
  pl: 'Zwrot za kartę podarunkową',
  uk: 'Повернення за подарунковий сертифікат',
  ru: 'Возврат за подарочный сертификат',
  en: 'Gift voucher refund',
  lt: 'Pinigų grąžinimas už dovanų kuponą',
  de: 'Erstattung eines Geschenkgutscheins',
  fr: 'Remboursement de la carte cadeau',
  es: 'Reembolso de tarjeta regalo',
  it: 'Rimborso buono regalo',
  pt: 'Reembolso do cartão presente',
  lv: 'Naudas atmaksa par dāvanu karti',
  et: 'Kinkekaardi tagasimakse',
  cs: 'Vrácení peněz za dárkový poukaz',
  sk: 'Vrátenie peňazí za darčekovú poukážku',
  nl: 'Terugbetaling cadeaubon',
  ro: 'Rambursare voucher cadou',
  bg: 'Възстановяване на сума за подаръчен ваучер',
  hr: 'Povrat novca za poklon bon',
  sl: 'Vračilo denarja za darilni bon',
  da: 'Tilbagebetaling af gavekort',
  sv: 'Återbetalning av presentkort',
  fi: 'Lahjakortin hyvitys',
  el: 'Επιστροφή χρημάτων για δωροκάρτα',
  hu: 'Ajándékutalvány visszatérítése',
};

const TEXTS: Record<CsvLocale, TillCsvTexts> = {
  pl: {
    header: [
      'Data',
      'Godzina',
      'Rodzaj',
      'Kwota',
      'Powinno być',
      'Różnica',
      'Powód / notatka',
      'Kto',
      'Bez gotówki',
    ],
    kind: { in: 'Wpłata do kasy', out: 'Wypłata z kasy', close: 'Zamknięcie kasy' },
  },
  uk: {
    header: [
      'Дата',
      'Час',
      'Операція',
      'Сума',
      'Мало бути',
      'Різниця',
      'Причина / нотатка',
      'Хто',
      'Безготівково',
    ],
    kind: { in: 'Внесення в касу', out: 'Вилучення з каси', close: 'Закриття каси' },
  },
  ru: {
    header: [
      'Дата',
      'Время',
      'Операция',
      'Сумма',
      'Должно быть',
      'Разница',
      'Причина / заметка',
      'Кто',
      'Безналично',
    ],
    kind: { in: 'Внесение в кассу', out: 'Изъятие из кассы', close: 'Закрытие кассы' },
  },
  en: {
    header: [
      'Date',
      'Time',
      'Entry',
      'Amount',
      'Should be',
      'Difference',
      'Reason / note',
      'By',
      'Not in cash',
    ],
    kind: { in: 'Cash put in', out: 'Cash taken out', close: 'Till closed' },
  },
  lt: {
    header: [
      'Data',
      'Laikas',
      'Operacija',
      'Suma',
      'Turėtų būti',
      'Skirtumas',
      'Priežastis / pastaba',
      'Kas',
      'Ne grynaisiais',
    ],
    kind: { in: 'Įnešimas į kasą', out: 'Išėmimas iš kasos', close: 'Kasos uždarymas' },
  },
  de: {
    header: [
      'Datum',
      'Uhrzeit',
      'Vorgang',
      'Betrag',
      'Soll',
      'Differenz',
      'Grund / Notiz',
      'Wer',
      'Bargeldlos',
    ],
    kind: {
      in: 'Einzahlung in die Kasse',
      out: 'Entnahme aus der Kasse',
      close: 'Kassenabschluss',
    },
  },
  fr: {
    header: [
      'Date',
      'Heure',
      'Opération',
      'Montant',
      'Attendu',
      'Écart',
      'Motif / note',
      'Par',
      'Hors espèces',
    ],
    kind: { in: 'Entrée en caisse', out: 'Sortie de caisse', close: 'Clôture de caisse' },
  },
  es: {
    header: [
      'Fecha',
      'Hora',
      'Operación',
      'Importe',
      'Debería haber',
      'Diferencia',
      'Motivo / nota',
      'Quién',
      'Sin efectivo',
    ],
    kind: { in: 'Entrada en caja', out: 'Salida de caja', close: 'Cierre de caja' },
  },
  it: {
    header: [
      'Data',
      'Ora',
      'Operazione',
      'Importo',
      'Previsto',
      'Differenza',
      'Motivo / nota',
      'Chi',
      'Non in contanti',
    ],
    kind: { in: 'Versamento in cassa', out: 'Prelievo dalla cassa', close: 'Chiusura cassa' },
  },
  pt: {
    header: [
      'Data',
      'Hora',
      'Operação',
      'Valor',
      'Deveria haver',
      'Diferença',
      'Motivo / nota',
      'Quem',
      'Sem numerário',
    ],
    kind: { in: 'Entrada em caixa', out: 'Saída de caixa', close: 'Fecho de caixa' },
  },
  lv: {
    header: [
      'Datums',
      'Laiks',
      'Veids',
      'Summa',
      'Jābūt',
      'Starpība',
      'Iemesls / piezīme',
      'Kas',
      'Bez skaidras naudas',
    ],
    kind: { in: 'Iemaksa kasē', out: 'Izmaksa no kases', close: 'Kases slēgšana' },
  },
  et: {
    header: [
      'Kuupäev',
      'Kellaaeg',
      'Liik',
      'Summa',
      'Peaks olema',
      'Vahe',
      'Põhjus / märkus',
      'Kes',
      'Sularahata',
    ],
    kind: { in: 'Sissemakse kassasse', out: 'Väljamakse kassast', close: 'Kassa sulgemine' },
  },
  cs: {
    header: [
      'Datum',
      'Čas',
      'Druh',
      'Částka',
      'Mělo být',
      'Rozdíl',
      'Důvod / poznámka',
      'Kdo',
      'Bezhotovostně',
    ],
    kind: { in: 'Vklad do pokladny', out: 'Výběr z pokladny', close: 'Uzavření pokladny' },
  },
  sk: {
    header: [
      'Dátum',
      'Čas',
      'Typ',
      'Suma',
      'Má byť',
      'Rozdiel',
      'Dôvod / poznámka',
      'Kto',
      'Bezhotovostne',
    ],
    kind: { in: 'Vklad do pokladne', out: 'Výber z pokladne', close: 'Uzavretie pokladne' },
  },
  nl: {
    header: [
      'Datum',
      'Tijd',
      'Soort',
      'Bedrag',
      'Moet zijn',
      'Verschil',
      'Reden / notitie',
      'Wie',
      'Niet contant',
    ],
    kind: { in: 'In de kassa', out: 'Uit de kassa', close: 'Kassa gesloten' },
  },
  ro: {
    header: [
      'Dată',
      'Oră',
      'Operațiune',
      'Sumă',
      'Ar trebui să fie',
      'Diferență',
      'Motiv / notă',
      'Cine',
      'Fără numerar',
    ],
    kind: {
      in: 'Introducere în casă',
      out: 'Scoatere din casă',
      close: 'Închiderea casei',
    },
  },
  bg: {
    header: [
      'Дата',
      'Час',
      'Вид',
      'Сума',
      'Трябва да има',
      'Разлика',
      'Причина / бележка',
      'Кой',
      'Не в брой',
    ],
    kind: { in: 'Внасяне в касата', out: 'Теглене от касата', close: 'Приключване на касата' },
  },
  hr: {
    header: [
      'Datum',
      'Vrijeme',
      'Vrsta',
      'Iznos',
      'Treba biti',
      'Razlika',
      'Razlog / bilješka',
      'Tko',
      'Bezgotovinski',
    ],
    kind: {
      in: 'Uplata u blagajnu',
      out: 'Isplata iz blagajne',
      close: 'Zatvaranje blagajne',
    },
  },
  sl: {
    header: [
      'Datum',
      'Ura',
      'Vrsta',
      'Znesek',
      'Moralo bi biti',
      'Razlika',
      'Razlog / opomba',
      'Kdo',
      'Brez gotovine',
    ],
    kind: { in: 'Polog v blagajno', out: 'Dvig iz blagajne', close: 'Zaključek blagajne' },
  },
  da: {
    header: [
      'Dato',
      'Tidspunkt',
      'Type',
      'Beløb',
      'Bør være',
      'Difference',
      'Årsag / note',
      'Hvem',
      'Ikke kontant',
    ],
    kind: {
      in: 'Indbetaling i kassen',
      out: 'Udbetaling fra kassen',
      close: 'Kasselukning',
    },
  },
  sv: {
    header: [
      'Datum',
      'Tid',
      'Typ',
      'Belopp',
      'Ska vara',
      'Differens',
      'Orsak / anteckning',
      'Vem',
      'Ej kontant',
    ],
    kind: { in: 'Insättning i kassan', out: 'Uttag ur kassan', close: 'Kassan stängd' },
  },
  fi: {
    header: [
      'Päivä',
      'Kellonaika',
      'Tapahtuma',
      'Summa',
      'Pitäisi olla',
      'Erotus',
      'Syy / muistiinpano',
      'Kuka',
      'Muu kuin käteinen',
    ],
    kind: { in: 'Pano kassaan', out: 'Otto kassasta', close: 'Kassa suljettu' },
  },
  el: {
    header: [
      'Ημερομηνία',
      'Ώρα',
      'Είδος',
      'Ποσό',
      'Αναμενόμενο',
      'Διαφορά',
      'Λόγος / σημείωση',
      'Ποιος',
      'Χωρίς μετρητά',
    ],
    kind: { in: 'Κατάθεση στο ταμείο', out: 'Ανάληψη από το ταμείο', close: 'Κλείσιμο ταμείου' },
  },
  hu: {
    header: [
      'Dátum',
      'Idő',
      'Típus',
      'Összeg',
      'Várt összeg',
      'Eltérés',
      'Ok / jegyzet',
      'Ki',
      'Nem készpénz',
    ],
    kind: { in: 'Befizetés a kasszába', out: 'Kifizetés a kasszából', close: 'Kassza zárása' },
  },
};

export function tillCsv(lines: TillCsvLine[], locale: CsvLocale): string {
  const t = TEXTS[locale];
  const out = [t.header.map(cell).join(';')];
  for (const l of lines) {
    const close = l.kind === 'close' && l.expectedGrosze !== null;
    // The difference is a number with its sign ("-10,00"), written as it is — the formula
    // guard in cell() would turn a leading minus into text.
    const difference = close ? amount(l.amountGrosze - l.expectedGrosze!, locale) : '';
    out.push(
      [
        cell(l.date),
        cell(l.time),
        cell(t.kind[l.kind]),
        amount(l.amountGrosze, locale),
        close ? amount(l.expectedGrosze!, locale) : '',
        difference,
        cell(l.note ?? ''),
        cell(l.by),
        l.kind === 'close' && l.nonCashGrosze !== null ? amount(l.nonCashGrosze, locale) : '',
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
