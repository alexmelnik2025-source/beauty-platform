/**
 * Task 494: "CSV bonów" — the salon's gift vouchers as a CSV file for the accountant: one line per
 * voucher, oldest first, with what was sold, what was paid with it and what is left. Same file
 * format as the visits CSV (task 30): UTF-8 with a byte order mark, ";" between the columns, a
 * decimal comma (point for en).
 */

import { amount, cell, type CsvLocale } from '../reports/visits-csv';
import { US_GIFT_CARD_WORDS } from './us-gift-card-words';

export type VoucherCsvStatus = 'active' | 'used' | 'expired' | 'cancelled';

export interface VoucherCsvLine {
  code: string;
  /** The day it was sold (the salon's own date). */
  soldDate: string;
  soldBy: string;
  recipient: string | null;
  amountGrosze: number;
  balanceGrosze: number;
  /** The last day it may be used, or null for no end. */
  validUntil: string | null;
  /** A salon in the USA: said in words instead of an empty cell. */
  neverExpires?: boolean;
  status: VoucherCsvStatus;
  note: string | null;
  /** Task 549: how the client paid for it, or null when not noted. */
  paymentMethod: VoucherCsvPayment | null;
}

export type VoucherCsvPayment = 'cash' | 'card' | 'blik' | 'transfer' | 'other';

interface VoucherCsvTexts {
  header: [
    code: string,
    soldDate: string,
    soldBy: string,
    recipient: string,
    amount: string,
    used: string,
    left: string,
    validUntil: string,
    status: string,
    note: string,
    payment: string,
  ];
  status: Record<VoucherCsvStatus, string>;
  payment: Record<VoucherCsvPayment, string>;
}

const TEXTS: Record<CsvLocale, VoucherCsvTexts> = {
  pl: {
    header: [
      'Kod',
      'Data sprzedaży',
      'Sprzedał(a)',
      'Dla kogo',
      'Kwota',
      'Wykorzystano',
      'Pozostało',
      'Ważna do',
      'Status',
      'Notatka',
      'Sposób płatności',
    ],
    status: {
      active: 'Aktywna',
      used: 'Wykorzystana',
      expired: 'Wygasła',
      cancelled: 'Anulowana',
    },
    payment: { cash: 'Gotówka', card: 'Karta', blik: 'BLIK', transfer: 'Przelew', other: 'Inna' },
  },
  uk: {
    header: [
      'Код',
      'Дата продажу',
      'Продав(ла)',
      'Для кого',
      'Сума',
      'Використано',
      'Залишок',
      'Дійсний до',
      'Статус',
      'Нотатка',
      'Спосіб оплати',
    ],
    status: {
      active: 'Активний',
      used: 'Використаний',
      expired: 'Термін минув',
      cancelled: 'Скасований',
    },
    payment: { cash: 'Готівка', card: 'Картка', blik: 'BLIK', transfer: 'Переказ', other: 'Інше' },
  },
  ru: {
    header: [
      'Код',
      'Дата продажи',
      'Продал(а)',
      'Для кого',
      'Сумма',
      'Использовано',
      'Остаток',
      'Действует до',
      'Статус',
      'Заметка',
      'Способ оплаты',
    ],
    status: {
      active: 'Активен',
      used: 'Использован',
      expired: 'Срок истёк',
      cancelled: 'Отменён',
    },
    payment: {
      cash: 'Наличные',
      card: 'Карта',
      blik: 'BLIK',
      transfer: 'Перевод',
      other: 'Другое',
    },
  },
  en: {
    header: [
      'Code',
      'Sold on',
      'Sold by',
      'For',
      'Amount',
      'Used',
      'Left',
      'Valid until',
      'Status',
      'Note',
      'Payment',
    ],
    status: { active: 'Active', used: 'Used', expired: 'Expired', cancelled: 'Cancelled' },
    payment: { cash: 'Cash', card: 'Card', blik: 'BLIK', transfer: 'Transfer', other: 'Other' },
  },
  lt: {
    header: [
      'Kodas',
      'Pardavimo data',
      'Pardavė',
      'Kam',
      'Suma',
      'Panaudota',
      'Liko',
      'Galioja iki',
      'Būsena',
      'Pastaba',
      'Mokėjimo būdas',
    ],
    status: {
      active: 'Galioja',
      used: 'Panaudota',
      expired: 'Nebegalioja',
      cancelled: 'Anuliuota',
    },
    payment: {
      cash: 'Grynieji',
      card: 'Kortelė',
      blik: 'BLIK',
      transfer: 'Pavedimas',
      other: 'Kita',
    },
  },
  de: {
    header: [
      'Code',
      'Verkauft am',
      'Verkauft von',
      'Für',
      'Betrag',
      'Eingelöst',
      'Restbetrag',
      'Gültig bis',
      'Status',
      'Notiz',
      'Zahlungsart',
    ],
    status: {
      active: 'Gültig',
      used: 'Aufgebraucht',
      expired: 'Abgelaufen',
      cancelled: 'Storniert',
    },
    payment: { cash: 'Bar', card: 'Karte', blik: 'BLIK', transfer: 'Überweisung', other: 'Andere' },
  },
  fr: {
    header: [
      'Code',
      'Vendue le',
      'Vendue par',
      'Pour',
      'Montant',
      'Utilisé',
      'Reste',
      'Valable jusqu’au',
      'Statut',
      'Note',
      'Mode de paiement',
    ],
    status: { active: 'Active', used: 'Utilisée', expired: 'Expirée', cancelled: 'Annulée' },
    payment: { cash: 'Espèces', card: 'Carte', blik: 'BLIK', transfer: 'Virement', other: 'Autre' },
  },
  es: {
    header: [
      'Código',
      'Fecha de venta',
      'Vendida por',
      'Para',
      'Importe',
      'Usado',
      'Restante',
      'Válida hasta',
      'Estado',
      'Nota',
      'Forma de pago',
    ],
    status: { active: 'Activa', used: 'Usada', expired: 'Caducada', cancelled: 'Anulada' },
    payment: {
      cash: 'Efectivo',
      card: 'Tarjeta',
      blik: 'BLIK',
      transfer: 'Transferencia',
      other: 'Otra',
    },
  },
  it: {
    header: [
      'Codice',
      'Data di vendita',
      'Venduta da',
      'Per',
      'Importo',
      'Usato',
      'Residuo',
      'Valida fino al',
      'Stato',
      'Nota',
      'Metodo di pagamento',
    ],
    status: { active: 'Attiva', used: 'Usata', expired: 'Scaduta', cancelled: 'Annullata' },
    payment: {
      cash: 'Contanti',
      card: 'Carta',
      blik: 'BLIK',
      transfer: 'Bonifico',
      other: 'Altro',
    },
  },
  pt: {
    header: [
      'Código',
      'Data da venda',
      'Vendido por',
      'Para',
      'Valor',
      'Usado',
      'Restante',
      'Válido até',
      'Estado',
      'Nota',
      'Forma de pagamento',
    ],
    status: { active: 'Ativo', used: 'Usado', expired: 'Expirado', cancelled: 'Cancelado' },
    payment: {
      cash: 'Dinheiro',
      card: 'Cartão',
      blik: 'BLIK',
      transfer: 'Transferência',
      other: 'Outra',
    },
  },
  lv: {
    header: [
      'Kods',
      'Pārdošanas datums',
      'Pārdeva',
      'Kam',
      'Summa',
      'Izmantots',
      'Atlicis',
      'Derīga līdz',
      'Statuss',
      'Piezīme',
      'Maksājuma veids',
    ],
    status: {
      active: 'Derīga',
      used: 'Izmantota',
      expired: 'Beidzies termiņš',
      cancelled: 'Anulēta',
    },
    payment: {
      cash: 'Skaidra nauda',
      card: 'Karte',
      blik: 'BLIK',
      transfer: 'Pārskaitījums',
      other: 'Cits',
    },
  },
  et: {
    header: [
      'Kood',
      'Müügikuupäev',
      'Müüja',
      'Kellele',
      'Summa',
      'Kasutatud',
      'Jääk',
      'Kehtib kuni',
      'Olek',
      'Märkus',
      'Makseviis',
    ],
    status: {
      active: 'Kehtiv',
      used: 'Kasutatud',
      expired: 'Aegunud',
      cancelled: 'Tühistatud',
    },
    payment: { cash: 'Sularaha', card: 'Kaart', blik: 'BLIK', transfer: 'Ülekanne', other: 'Muu' },
  },
  cs: {
    header: [
      'Kód',
      'Datum prodeje',
      'Prodal(a)',
      'Pro koho',
      'Částka',
      'Využito',
      'Zbývá',
      'Platí do',
      'Stav',
      'Poznámka',
      'Způsob platby',
    ],
    status: { active: 'Platný', used: 'Využitý', expired: 'Vypršel', cancelled: 'Zrušený' },
    payment: { cash: 'Hotovost', card: 'Karta', blik: 'BLIK', transfer: 'Převod', other: 'Jiný' },
  },
  sk: {
    header: [
      'Kód',
      'Dátum predaja',
      'Kto predal',
      'Pre koho',
      'Suma',
      'Použité',
      'Zostáva',
      'Platí do',
      'Stav',
      'Poznámka',
      'Spôsob platby',
    ],
    status: {
      active: 'Platná',
      used: 'Vyčerpaná',
      expired: 'Prepadnutá',
      cancelled: 'Zrušená',
    },
    payment: { cash: 'Hotovosť', card: 'Karta', blik: 'BLIK', transfer: 'Prevod', other: 'Iné' },
  },
  nl: {
    header: [
      'Code',
      'Verkocht op',
      'Verkocht door',
      'Voor wie',
      'Bedrag',
      'Gebruikt',
      'Nog over',
      'Geldig tot en met',
      'Status',
      'Notitie',
      'Betaalwijze',
    ],
    status: { active: 'Geldig', used: 'Opgebruikt', expired: 'Verlopen', cancelled: 'Geannuleerd' },
    payment: {
      cash: 'Contant',
      card: 'Pin',
      blik: 'BLIK',
      transfer: 'Overschrijving',
      other: 'Anders',
    },
  },
  ro: {
    header: [
      'Cod',
      'Data vânzării',
      'Vândut de',
      'Pentru cine',
      'Sumă',
      'Folosit',
      'Rămas',
      'Valabil până pe',
      'Stare',
      'Notă',
      'Metoda de plată',
    ],
    status: { active: 'Valabil', used: 'Folosit', expired: 'Expirat', cancelled: 'Anulat' },
    payment: {
      cash: 'Numerar',
      card: 'Card',
      blik: 'BLIK',
      transfer: 'Transfer bancar',
      other: 'Alta',
    },
  },
  bg: {
    header: [
      'Код',
      'Дата на продажба',
      'Продаден от',
      'За кого',
      'Сума',
      'Използвано',
      'Остатък',
      'Валиден до',
      'Статус',
      'Бележка',
      'Начин на плащане',
    ],
    status: {
      active: 'Валиден',
      used: 'Използван',
      expired: 'Изтекъл',
      cancelled: 'Анулиран',
    },
    payment: {
      cash: 'В брой',
      card: 'Карта',
      blik: 'BLIK',
      transfer: 'Банков превод',
      other: 'Друг',
    },
  },
  hr: {
    header: [
      'Kod',
      'Datum prodaje',
      'Prodao/la',
      'Za koga',
      'Iznos',
      'Iskorišteno',
      'Preostalo',
      'Vrijedi do',
      'Status',
      'Bilješka',
      'Način plaćanja',
    ],
    status: {
      active: 'Važeći',
      used: 'Iskorišten',
      expired: 'Istekao',
      cancelled: 'Poništen',
    },
    payment: {
      cash: 'Gotovina',
      card: 'Kartica',
      blik: 'BLIK',
      transfer: 'Bankovni prijenos',
      other: 'Drugo',
    },
  },
  sl: {
    header: [
      'Koda',
      'Datum prodaje',
      'Prodal(-a)',
      'Za koga',
      'Znesek',
      'Porabljeno',
      'Ostalo',
      'Velja do',
      'Status',
      'Opomba',
      'Način plačila',
    ],
    status: { active: 'Veljaven', used: 'Porabljen', expired: 'Potekel', cancelled: 'Preklican' },
    payment: {
      cash: 'Gotovina',
      card: 'Kartica',
      blik: 'BLIK',
      transfer: 'Nakazilo',
      other: 'Drugo',
    },
  },
  da: {
    header: [
      'Kode',
      'Solgt den',
      'Solgt af',
      'Til',
      'Beløb',
      'Brugt',
      'Tilbage',
      'Gælder til',
      'Status',
      'Note',
      'Betalingsmåde',
    ],
    status: { active: 'Gyldigt', used: 'Brugt op', expired: 'Udløbet', cancelled: 'Annulleret' },
    payment: {
      cash: 'Kontant',
      card: 'Kort',
      blik: 'BLIK',
      transfer: 'Overførsel',
      other: 'Andet',
    },
  },
  sv: {
    header: [
      'Kod',
      'Försäljningsdatum',
      'Sålt av',
      'Till vem',
      'Belopp',
      'Använt',
      'Kvar',
      'Giltigt till',
      'Status',
      'Anteckning',
      'Betalsätt',
    ],
    status: {
      active: 'Giltigt',
      used: 'Förbrukat',
      expired: 'Utgånget',
      cancelled: 'Makulerat',
    },
    payment: {
      cash: 'Kontant',
      card: 'Kort',
      blik: 'BLIK',
      transfer: 'Överföring',
      other: 'Annat',
    },
  },
  fi: {
    header: [
      'Koodi',
      'Myyntipäivä',
      'Myyjä',
      'Kenelle',
      'Summa',
      'Käytetty',
      'Jäljellä',
      'Voimassa asti',
      'Tila',
      'Muistiinpano',
      'Maksutapa',
    ],
    status: {
      active: 'Voimassa',
      used: 'Käytetty',
      expired: 'Vanhentunut',
      cancelled: 'Mitätöity',
    },
    payment: {
      cash: 'Käteinen',
      card: 'Kortti',
      blik: 'BLIK',
      transfer: 'Tilisiirto',
      other: 'Muu',
    },
  },
  el: {
    header: [
      'Κωδικός',
      'Ημερομηνία πώλησης',
      'Πωλητής',
      'Για ποιον',
      'Ποσό',
      'Χρησιμοποιήθηκε',
      'Υπόλοιπο',
      'Ισχύει έως',
      'Κατάσταση',
      'Σημείωση',
      'Τρόπος πληρωμής',
    ],
    status: {
      active: 'Σε ισχύ',
      used: 'Εξαντλήθηκε',
      expired: 'Έληξε',
      cancelled: 'Ακυρώθηκε',
    },
    payment: { cash: 'Μετρητά', card: 'Κάρτα', blik: 'BLIK', transfer: 'Έμβασμα', other: 'Άλλο' },
  },
  hu: {
    header: [
      'Kód',
      'Eladás dátuma',
      'Eladta',
      'Kinek',
      'Összeg',
      'Felhasználva',
      'Maradt',
      'Érvényes eddig',
      'Állapot',
      'Jegyzet',
      'Fizetési mód',
    ],
    status: {
      active: 'Érvényes',
      used: 'Felhasználva',
      expired: 'Lejárt',
      cancelled: 'Érvénytelenítve',
    },
    payment: {
      cash: 'Készpénz',
      card: 'Kártya',
      blik: 'BLIK',
      transfer: 'Átutalás',
      other: 'Egyéb',
    },
  },
};

// A spreadsheet reads e.g. 234567E2 as 23456700, even in quotes. Use the printed
// voucher format for those codes only. The salon accepts the dash on lookup.
function codeCell(code: string): string {
  const scientific = /^\d+E\d+$/.test(code) && Number.isFinite(Number(code));
  return cell(scientific ? `${code.slice(0, 4)}-${code.slice(4)}` : code);
}

export function vouchersCsv(lines: VoucherCsvLine[], locale: CsvLocale): string {
  const t = TEXTS[locale];
  const out = [t.header.map(cell).join(';')];
  for (const l of lines) {
    out.push(
      [
        codeCell(l.code),
        cell(l.soldDate),
        cell(l.soldBy),
        cell(l.recipient ?? ''),
        amount(l.amountGrosze, locale),
        amount(l.amountGrosze - l.balanceGrosze, locale),
        amount(l.balanceGrosze, locale),
        cell(l.validUntil ?? (l.neverExpires ? US_GIFT_CARD_WORDS[locale].noExpiration : '')),
        cell(t.status[l.status]),
        cell(l.note ?? ''),
        cell(l.paymentMethod ? t.payment[l.paymentMethod] : ''),
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}

/**
 * Task 533: "CSV płatności bonami" — every payment taken with the salon's vouchers, oldest first:
 * when, which voucher, how much, for what, who took it and — when it was undone (task 530) — on
 * which day. For the accountant to match the till; same file format as above.
 */
export interface VoucherUseCsvLine {
  /** The salon's own date and time of the payment. */
  date: string;
  time: string;
  code: string;
  recipient: string | null;
  amountGrosze: number;
  note: string | null;
  /** USA: the rest given to the client in cash. */
  cashOut?: boolean;
  by: string;
  /** The salon's own date it was undone, or null. */
  undoneDate: string | null;
  /** Task 543: the visit it paid for — its date and time ("2026-11-17 10:00") — or null. */
  visit: string | null;
  /** Task 543: the specialist of that visit, or null. */
  visitStaff: string | null;
}

const USE_HEADERS: Record<CsvLocale, string[]> = {
  pl: [
    'Data',
    'Godzina',
    'Kod karty podarunkowej',
    'Dla kogo',
    'Kwota',
    'Za co',
    'Przyjął(a)',
    'Cofnięta',
    'Wizyta',
    'Specjalista wizyty',
  ],
  uk: [
    'Дата',
    'Час',
    'Код сертифіката',
    'Для кого',
    'Сума',
    'За що',
    'Прийняв(ла)',
    'Скасована',
    'Візит',
    'Майстер візиту',
  ],
  ru: [
    'Дата',
    'Время',
    'Код сертификата',
    'Для кого',
    'Сумма',
    'За что',
    'Принял(а)',
    'Отменена',
    'Визит',
    'Мастер визита',
  ],
  en: [
    'Date',
    'Time',
    'Voucher code',
    'For',
    'Amount',
    'Paid for',
    'Taken by',
    'Undone',
    'Visit',
    'Visit specialist',
  ],
  lt: [
    'Data',
    'Laikas',
    'Dovanų kortelės kodas',
    'Kam',
    'Suma',
    'Už ką',
    'Priėmė',
    'Atšaukta',
    'Vizitas',
    'Vizito specialistas',
  ],
  de: [
    'Datum',
    'Uhrzeit',
    'Code der Geschenkkarte',
    'Für',
    'Betrag',
    'Wofür',
    'Angenommen von',
    'Rückgängig gemacht am',
    'Termin',
    'Fachkraft des Termins',
  ],
  fr: [
    'Date',
    'Heure',
    'Code de la carte cadeau',
    'Pour',
    'Montant',
    'Objet',
    'Encaissé par',
    'Annulé le',
    'Rendez-vous',
    'Spécialiste du rendez-vous',
  ],
  es: [
    'Fecha',
    'Hora',
    'Código de la tarjeta regalo',
    'Para',
    'Importe',
    'Concepto',
    'Cobrado por',
    'Deshecho el',
    'Cita',
    'Especialista de la cita',
  ],
  it: [
    'Data',
    'Ora',
    'Codice della carta regalo',
    'Per',
    'Importo',
    'Per cosa',
    'Accettato da',
    'Stornato il',
    'Appuntamento',
    'Specialista dell’appuntamento',
  ],
  pt: [
    'Data',
    'Hora',
    'Código do cartão-oferta',
    'Para',
    'Valor',
    'Referente a',
    'Recebido por',
    'Anulado em',
    'Marcação',
    'Especialista da marcação',
  ],
  lv: [
    'Datums',
    'Laiks',
    'Dāvanu kartes kods',
    'Kam',
    'Summa',
    'Par ko',
    'Pieņēma',
    'Atsaukts',
    'Vizīte',
    'Vizītes speciālists',
  ],
  et: [
    'Kuupäev',
    'Kellaaeg',
    'Kinkekaardi kood',
    'Kellele',
    'Summa',
    'Mille eest',
    'Vastuvõtja',
    'Tagasi võetud',
    'Visiit',
    'Visiidi spetsialist',
  ],
  cs: [
    'Datum',
    'Čas',
    'Kód poukazu',
    'Pro koho',
    'Částka',
    'Za co',
    'Přijal(a)',
    'Vráceno',
    'Návštěva',
    'Specialista návštěvy',
  ],
  sk: [
    'Dátum',
    'Čas',
    'Kód darčekovej poukážky',
    'Pre koho',
    'Suma',
    'Za čo',
    'Kto prijal',
    'Vrátené späť',
    'Návšteva',
    'Špecialista návštevy',
  ],
  nl: [
    'Datum',
    'Tijd',
    'Code van de cadeaubon',
    'Voor wie',
    'Bedrag',
    'Waarvoor',
    'Aangenomen door',
    'Teruggedraaid op',
    'Afspraak',
    'Specialist van de afspraak',
  ],
  ro: [
    'Dată',
    'Oră',
    'Codul cardului cadou',
    'Pentru cine',
    'Sumă',
    'Pentru ce',
    'Primit de',
    'Retras la',
    'Programare',
    'Specialistul programării',
  ],
  bg: [
    'Дата',
    'Час',
    'Код на ваучера',
    'За кого',
    'Сума',
    'За какво',
    'Приел плащането',
    'Върнато на',
    'Посещение',
    'Специалист при посещението',
  ],
  hr: [
    'Datum',
    'Vrijeme',
    'Kod poklon bona',
    'Za koga',
    'Iznos',
    'Za što',
    'Primio/la',
    'Poništeno',
    'Termin',
    'Djelatnik na terminu',
  ],
  sl: [
    'Datum',
    'Ura',
    'Koda darilnega bona',
    'Za koga',
    'Znesek',
    'Za kaj',
    'Sprejel(-a)',
    'Razveljavljeno',
    'Termin',
    'Izvajalec termina',
  ],
  da: [
    'Dato',
    'Tidspunkt',
    'Gavekortets kode',
    'Til',
    'Beløb',
    'For hvad',
    'Modtaget af',
    'Fortrudt',
    'Tid',
    'Behandler for tiden',
  ],
  sv: [
    'Datum',
    'Tid',
    'Presentkortets kod',
    'Till vem',
    'Belopp',
    'För vad',
    'Mottaget av',
    'Ångrad',
    'Besök',
    'Besökets specialist',
  ],
  fi: [
    'Päivä',
    'Kellonaika',
    'Lahjakortin koodi',
    'Kenelle',
    'Summa',
    'Mistä maksettu',
    'Vastaanottaja',
    'Kumottu',
    'Käynti',
    'Käynnin tekijä',
  ],
  el: [
    'Ημερομηνία',
    'Ώρα',
    'Κωδικός δωροκάρτας',
    'Για ποιον',
    'Ποσό',
    'Για τι',
    'Παρέλαβε',
    'Αναιρέθηκε',
    'Ραντεβού',
    'Ειδικός του ραντεβού',
  ],
  hu: [
    'Dátum',
    'Idő',
    'Ajándékkártya kódja',
    'Kinek',
    'Összeg',
    'Miért',
    'Átvette',
    'Visszavonva',
    'Időpont',
    'Az időpont szakembere',
  ],
};

export function voucherUsesCsv(lines: VoucherUseCsvLine[], locale: CsvLocale): string {
  const out = [USE_HEADERS[locale].map(cell).join(';')];
  for (const l of lines) {
    out.push(
      [
        cell(l.date),
        cell(l.time),
        codeCell(l.code),
        cell(l.recipient ?? ''),
        amount(l.amountGrosze, locale),
        cell(l.cashOut ? US_GIFT_CARD_WORDS[locale].cashOut : (l.note ?? '')),
        cell(l.by),
        cell(l.undoneDate ?? ''),
        cell(l.visit ?? ''),
        cell(l.visitStaff ?? ''),
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
