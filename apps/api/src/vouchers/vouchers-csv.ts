/**
 * Task 494: "CSV bonów" — the salon's gift vouchers as a CSV file for the accountant: one line per
 * voucher, oldest first, with what was sold, what was paid with it and what is left. Same file
 * format as the visits CSV (task 30): UTF-8 with a byte order mark, ";" between the columns, a
 * decimal comma (point for en).
 */

import { amount, cell, type CsvLocale } from '../reports/visits-csv';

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
    status: { active: 'Gültig', used: 'Eingelöst', expired: 'Abgelaufen', cancelled: 'Storniert' },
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
    status: { active: 'Ativo', used: 'Usado', expired: 'Expirado', cancelled: 'Anulado' },
    payment: {
      cash: 'Dinheiro',
      card: 'Cartão',
      blik: 'BLIK',
      transfer: 'Transferência',
      other: 'Outra',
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
        cell(l.validUntil ?? ''),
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
    'Grąžinta',
    'Vizitas',
    'Vizito specialistas',
  ],
  de: [
    'Datum',
    'Uhrzeit',
    'Gutscheincode',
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
    'Profesional de la cita',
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
    'Profissional da marcação',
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
        cell(l.note ?? ''),
        cell(l.by),
        cell(l.undoneDate ?? ''),
        cell(l.visit ?? ''),
        cell(l.visitStaff ?? ''),
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
