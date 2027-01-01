/**
 * Task 30: the visits of a period as a CSV file for the salon's accountant. Excel opens it as
 * it is: UTF-8 with a byte order mark, ";" between the columns and a decimal comma (the way
 * spreadsheets in Europe expect it; English gets a decimal point).
 * No client contacts — only the name the salon sees in its calendar.
 */

import type { PaymentMethod } from '../generated/prisma/client';

export const CSV_LOCALES = ['pl', 'uk', 'ru', 'en', 'lt', 'de', 'fr', 'es', 'it', 'pt'] as const;
export type CsvLocale = (typeof CSV_LOCALES)[number];

type Status = 'confirmed' | 'completed' | 'no_show' | 'cancelled';

interface CsvTexts {
  header: [
    date: string,
    time: string,
    specialist: string,
    service: string,
    client: string,
    status: string,
    source: string,
    price: string,
    discount: string,
    toPay: string,
    paid: string,
    method: string,
    tip: string,
    category: string,
    cancelledAt: string,
    coupon: string,
    tier: string,
    happyHours: string,
    commission: string,
    products: string,
    voucher: string,
  ];
  /** Task 227: how the client paid. */
  method: Record<PaymentMethod, string>;
  status: Record<Status, string>;
  cancelledByClient: string;
  online: string;
  manual: string;
  yes: string;
  no: string;
  walkIn: string;
}

const TEXTS: Record<CsvLocale, CsvTexts> = {
  pl: {
    header: [
      'Data',
      'Godzina',
      'Specjalista',
      'Usługa',
      'Klient',
      'Status',
      'Rezerwacja',
      'Cena',
      'Rabat',
      'Do zapłaty',
      'Opłacono',
      'Sposób płatności',
      'Napiwek',
      'Kategoria',
      'Odwołano (kiedy)',
      'Kupony',
      'Rabat poziomu',
      'Happy hours',
      'Prowizja',
      'Produkty',
      'Zapłacono kartą podarunkową',
    ],
    method: {
      cash: 'gotówka',
      card: 'karta',
      blik: 'BLIK',
      transfer: 'przelew',
      other: 'inna',
    },
    status: {
      confirmed: 'Zaplanowana',
      completed: 'Odbyła się',
      no_show: 'Nie przyszedł',
      cancelled: 'Odwołana przez salon',
    },
    cancelledByClient: 'Odwołana przez klienta',
    online: 'Online',
    manual: 'Salon',
    yes: 'tak',
    no: 'nie',
    walkIn: 'Klient bez karty',
  },
  uk: {
    header: [
      'Дата',
      'Час',
      'Спеціаліст',
      'Послуга',
      'Клієнт',
      'Статус',
      'Запис',
      'Ціна',
      'Знижка',
      'До сплати',
      'Оплачено',
      'Спосіб оплати',
      'Чайові',
      'Категорія',
      'Скасовано (коли)',
      'Купони',
      'Знижка рівня',
      'Happy hours',
      'Комісія',
      'Товари',
      'Оплачено сертифікатом',
    ],
    method: {
      cash: 'готівка',
      card: 'картка',
      blik: 'BLIK',
      transfer: 'переказ',
      other: 'інший',
    },
    status: {
      confirmed: 'Запланований',
      completed: 'Відбувся',
      no_show: 'Не прийшов',
      cancelled: 'Скасований салоном',
    },
    cancelledByClient: 'Скасований клієнтом',
    online: 'Онлайн',
    manual: 'Салон',
    yes: 'так',
    no: 'ні',
    walkIn: 'Клієнт без картки',
  },
  ru: {
    header: [
      'Дата',
      'Время',
      'Специалист',
      'Услуга',
      'Клиент',
      'Статус',
      'Запись',
      'Цена',
      'Скидка',
      'К оплате',
      'Оплачено',
      'Способ оплаты',
      'Чаевые',
      'Категория',
      'Отменён (когда)',
      'Купоны',
      'Скидка уровня',
      'Happy hours',
      'Комиссия',
      'Товары',
      'Оплачено сертификатом',
    ],
    method: {
      cash: 'наличные',
      card: 'карта',
      blik: 'BLIK',
      transfer: 'перевод',
      other: 'другой',
    },
    status: {
      confirmed: 'Запланирован',
      completed: 'Состоялся',
      no_show: 'Не пришёл',
      cancelled: 'Отменён салоном',
    },
    cancelledByClient: 'Отменён клиентом',
    online: 'Онлайн',
    manual: 'Салон',
    yes: 'да',
    no: 'нет',
    walkIn: 'Клиент без карты',
  },
  en: {
    header: [
      'Date',
      'Time',
      'Specialist',
      'Service',
      'Client',
      'Status',
      'Booked',
      'Price',
      'Discount',
      'To pay',
      'Paid',
      'Payment method',
      'Tip',
      'Category',
      'Cancelled at',
      'Coupons',
      'Tier discount',
      'Happy hours',
      'Commission',
      'Products',
      'Paid with voucher',
    ],
    method: {
      cash: 'cash',
      card: 'card',
      blik: 'BLIK',
      transfer: 'bank transfer',
      other: 'other',
    },
    status: {
      confirmed: 'Upcoming',
      completed: 'Completed',
      no_show: 'No-show',
      cancelled: 'Cancelled by the salon',
    },
    cancelledByClient: 'Cancelled by the client',
    online: 'Online',
    manual: 'Salon',
    yes: 'yes',
    no: 'no',
    walkIn: 'Walk-in client',
  },
  lt: {
    header: [
      'Data',
      'Laikas',
      'Specialistas',
      'Paslauga',
      'Klientas',
      'Būsena',
      'Rezervacija',
      'Kaina',
      'Nuolaida',
      'Mokėtina suma',
      'Apmokėta',
      'Mokėjimo būdas',
      'Arbatpinigiai',
      'Kategorija',
      'Atšaukta (kada)',
      'Kuponai',
      'Lygio nuolaida',
      'Happy hours',
      'Komisinis atlygis',
      'Produktai',
      'Apmokėta dovanų kortele',
    ],
    method: {
      cash: 'grynieji',
      card: 'kortelė',
      blik: 'BLIK',
      transfer: 'pavedimas',
      other: 'kita',
    },
    status: {
      confirmed: 'Suplanuotas',
      completed: 'Įvyko',
      no_show: 'Neatvyko',
      cancelled: 'Atšaukė salonas',
    },
    cancelledByClient: 'Atšaukė klientas',
    online: 'Internetu',
    manual: 'Salone',
    yes: 'taip',
    no: 'ne',
    walkIn: 'Klientas be kortelės',
  },
  de: {
    header: [
      'Datum',
      'Uhrzeit',
      'Fachkraft',
      'Leistung',
      'Kunde',
      'Status',
      'Gebucht',
      'Preis',
      'Rabatt',
      'Zu zahlen',
      'Bezahlt',
      'Zahlungsart',
      'Trinkgeld',
      'Kategorie',
      'Abgesagt am',
      'Coupons',
      'Stufenrabatt',
      'Happy Hours',
      'Provision',
      'Produkte',
      'Mit Gutschein bezahlt',
    ],
    method: { cash: 'bar', card: 'Karte', blik: 'BLIK', transfer: 'Überweisung', other: 'andere' },
    status: {
      confirmed: 'Geplant',
      completed: 'Abgeschlossen',
      no_show: 'Nicht erschienen',
      cancelled: 'Vom Salon abgesagt',
    },
    cancelledByClient: 'Vom Kunden abgesagt',
    online: 'Online',
    manual: 'Salon',
    yes: 'ja',
    no: 'nein',
    walkIn: 'Laufkunde',
  },
  fr: {
    header: [
      'Date',
      'Heure',
      'Spécialiste',
      'Prestation',
      'Client',
      'Statut',
      'Réservation',
      'Prix',
      'Réduction',
      'À payer',
      'Payé',
      'Mode de paiement',
      'Pourboire',
      'Catégorie',
      'Annulé le',
      'Coupons',
      'Réduction de niveau',
      'Happy hours',
      'Commission',
      'Produits',
      'Payé par carte cadeau',
    ],
    method: { cash: 'espèces', card: 'carte', blik: 'BLIK', transfer: 'virement', other: 'autre' },
    status: {
      confirmed: 'Prévu',
      completed: 'Terminé',
      no_show: 'Absent',
      cancelled: 'Annulé par le salon',
    },
    cancelledByClient: 'Annulé par le client',
    online: 'En ligne',
    manual: 'Salon',
    yes: 'oui',
    no: 'non',
    walkIn: 'Client de passage',
  },
  es: {
    header: [
      'Fecha',
      'Hora',
      'Profesional',
      'Servicio',
      'Cliente',
      'Estado',
      'Reserva',
      'Precio',
      'Descuento',
      'A pagar',
      'Pagado',
      'Forma de pago',
      'Propina',
      'Categoría',
      'Cancelada el',
      'Cupones',
      'Descuento de nivel',
      'Happy hours',
      'Comisión',
      'Productos',
      'Pagado con tarjeta regalo',
    ],
    method: {
      cash: 'efectivo',
      card: 'tarjeta',
      blik: 'BLIK',
      transfer: 'transferencia',
      other: 'otra',
    },
    status: {
      confirmed: 'Prevista',
      completed: 'Realizada',
      no_show: 'No acudió',
      cancelled: 'Cancelada por el salón',
    },
    cancelledByClient: 'Cancelada por el cliente',
    online: 'Online',
    manual: 'Salón',
    yes: 'sí',
    no: 'no',
    walkIn: 'Cliente sin ficha',
  },
  it: {
    header: [
      'Data',
      'Ora',
      'Specialista',
      'Servizio',
      'Cliente',
      'Stato',
      'Prenotazione',
      'Prezzo',
      'Sconto',
      'Da pagare',
      'Pagato',
      'Metodo di pagamento',
      'Mancia',
      'Categoria',
      'Annullato il',
      'Coupon',
      'Sconto livello',
      'Happy hours',
      'Provvigione',
      'Prodotti',
      'Pagato con carta regalo',
    ],
    method: { cash: 'contanti', card: 'carta', blik: 'BLIK', transfer: 'bonifico', other: 'altro' },
    status: {
      confirmed: 'In programma',
      completed: 'Completato',
      no_show: 'Non si è presentato',
      cancelled: 'Annullato dal salone',
    },
    cancelledByClient: 'Annullato dal cliente',
    online: 'Online',
    manual: 'Salone',
    yes: 'sì',
    no: 'no',
    walkIn: 'Cliente senza scheda',
  },
  pt: {
    header: [
      'Data',
      'Hora',
      'Profissional',
      'Serviço',
      'Cliente',
      'Estado',
      'Marcação',
      'Preço',
      'Desconto',
      'A pagar',
      'Pago',
      'Forma de pagamento',
      'Gorjeta',
      'Categoria',
      'Cancelada em',
      'Cupões',
      'Desconto de nível',
      'Happy hours',
      'Comissão',
      'Produtos',
      'Pago com cartão-oferta',
    ],
    method: {
      cash: 'dinheiro',
      card: 'cartão',
      blik: 'BLIK',
      transfer: 'transferência',
      other: 'outra',
    },
    status: {
      confirmed: 'Agendada',
      completed: 'Realizada',
      no_show: 'Não compareceu',
      cancelled: 'Cancelada pelo salão',
    },
    cancelledByClient: 'Cancelada pelo cliente',
    online: 'Online',
    manual: 'Salão',
    yes: 'sim',
    no: 'não',
    walkIn: 'Cliente sem ficha',
  },
};

export interface CsvVisit {
  date: string;
  time: string;
  staff: string;
  service: string;
  client: string | null;
  status: Status;
  cancelledBy: 'customer' | 'salon' | null;
  online: boolean;
  priceGrosze: number;
  discountGrosze: number;
  paid: boolean;
  /** Task 227: null = not said (or not paid). */
  method: PaymentMethod | null;
  /** Task 229: the tip the client left (0 = none). */
  tipGrosze: number;
  /** Task 257: the price-list category of the service; null = none. */
  category: string | null;
  /** Task 296: when the visit was cancelled, "YYYY-MM-DD HH:MM" in the salon's time; null = not. */
  cancelledAt: string | null;
  /** Task 306: the part of discountGrosze that is the client's tier discount (0 = none). */
  tierDiscountGrosze: number;
  /** Task 306: the happy-hour discount already in priceGrosze (0 = none). */
  happyHourGrosze: number;
  /**
   * Task 377: the specialist's commission on this visit — what it brought × their percent
   * (task 373), rounded to whole hundredths; null = not paid or no commission set.
   */
  commissionGrosze: number | null;
  /**
   * Task 426: what the products sold at this visit (task 394) came to — quantity × the price at
   * the time of the sale; 0 = none. Not part of the visit's price.
   */
  productsGrosze: number;
  /**
   * Task 544: what was paid for this visit with gift vouchers ("Zapłać bonem" in the visit card,
   * task 540), payments undone by "Cofnij płatność" left out; 0 = none.
   */
  voucherGrosze: number;
}

/** One cell: quoted when it holds the separator, a quote or a line break; no formula injection. */
export function cell(value: string): string {
  // A cell that starts with = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Importers may trim whitespace and accept both comma and semicolon as separators.
 * Only apply this to free text: decimal commas in money cells must stay numeric. */
export function reportTextCell(value: string): string {
  const escaped = cell(/^\s+[=+\-@]/.test(value) ? `'${value}` : value);
  return escaped.includes(',') && !escaped.startsWith('"') ? `"${escaped}"` : escaped;
}

export function amount(hundredths: number, locale: CsvLocale): string {
  const text = (hundredths / 100).toFixed(2);
  return locale === 'en' ? text : text.replace('.', ',');
}

/** Task 306: an amount, or an empty cell when it is zero. */
const optional = (hundredths: number, locale: CsvLocale): string =>
  hundredths > 0 ? amount(hundredths, locale) : '';

export function visitsCsv(visits: CsvVisit[], locale: CsvLocale): string {
  const t = TEXTS[locale];
  const lines = [t.header.map(cell).join(';')];
  for (const v of visits) {
    const status =
      v.status === 'cancelled' && v.cancelledBy === 'customer'
        ? t.cancelledByClient
        : t.status[v.status];
    lines.push(
      [
        v.date,
        v.time,
        reportTextCell(v.staff),
        reportTextCell(v.service),
        reportTextCell(v.client ?? t.walkIn),
        status,
        v.online ? t.online : t.manual,
        amount(v.priceGrosze, locale),
        amount(v.discountGrosze, locale),
        amount(v.priceGrosze - v.discountGrosze, locale),
        v.paid ? t.yes : t.no,
        v.paid && v.method ? t.method[v.method] : '',
        amount(v.tipGrosze, locale),
        reportTextCell(v.category ?? ''),
        v.cancelledAt ?? '',
        // Task 306: where the discount came from; empty cells when there was none.
        optional(v.discountGrosze - v.tierDiscountGrosze, locale),
        optional(v.tierDiscountGrosze, locale),
        optional(v.happyHourGrosze, locale),
        v.commissionGrosze === null ? '' : amount(v.commissionGrosze, locale),
        optional(v.productsGrosze, locale),
        optional(v.voucherGrosze, locale),
      ].join(';'),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
