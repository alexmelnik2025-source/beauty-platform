/**
 * Task 422: "CSV sprzedaży produktów" — every product sold at the visits of a period, for the
 * salon's accountant: when, who sold it, the product, how many, the price at the time of the sale
 * and the sum; then a total. Same file format as the visits CSV (task 30): UTF-8 with a byte
 * order mark, ";" between the columns, a decimal comma (point for en). No client data at all.
 *
 * Task 451: for owners and managers two more columns — the purchase price kept with the sale
 * ("Cena zakupu", empty when it was not written then) and the margin of the line ("Marża"); the
 * total row sums the margin of the lines that have one. A specialist's own file has neither.
 * When the salon pays VAT both are without VAT, and the two columns say so.
 */

import type { PaymentMethod } from '../generated/prisma/client';
import {
  amount,
  cell,
  paidWithVoucher,
  reportTextCell,
  SALES_TAX,
  type CsvLocale,
} from './visits-csv';

export interface ProductsCsvLine {
  /** The visit's date and time in the salon's own time. */
  date: string;
  time: string;
  staff: string;
  product: string;
  quantity: number;
  unitPriceGrosze: number;
  /** Task 451: the purchase price at the time of the sale; null = not written then. */
  unitCostGrosze: number | null;
  /** VAT inside the sum of the line; 0 when the salon did not pay it that day. */
  vatGrosze: number;
  /** How a counter sale was paid; null = sold at a visit or in an order. */
  counterMethod?: PaymentMethod | null;
  /** The line's part of the sales tax of its bill; only for a whole salon in the USA. */
  salesTaxGrosze?: number;
  counterVoucher?: boolean;
}

type Header = [
  date: string,
  time: string,
  staff: string,
  product: string,
  quantity: string,
  price: string,
  total: string,
];

const COST_HEADERS: Record<CsvLocale, [cost: string, margin: string]> = {
  pl: ['Cena zakupu', 'Marża'],
  uk: ['Закупівельна ціна', 'Маржа'],
  ru: ['Закупочная цена', 'Маржа'],
  en: ['Purchase price', 'Margin'],
  lt: ['Pirkimo kaina', 'Marža'],
  de: ['Einkaufspreis', 'Marge'],
  fr: ['Prix d’achat', 'Marge'],
  es: ['Precio de compra', 'Margen'],
  it: ['Prezzo di acquisto', 'Margine'],
  pt: ['Preço de compra', 'Margem'],
  lv: ['Iepirkuma cena', 'Bruto peļņa'],
  et: ['Ostuhind', 'Marginaal'],
  cs: ['Nákupní cena', 'Marže'],
  sk: ['Nákupná cena', 'Marža'],
  nl: ['Inkoopprijs', 'Marge'],
  ro: ['Preț de achiziție', 'Marjă'],
  bg: ['Покупна цена', 'Марж'],
  hr: ['Nabavna cijena', 'Marža'],
  sl: ['Nabavna cena', 'Marža'],
  da: ['Købspris', 'Avance'],
  sv: ['Inköpspris', 'Marginal'],
  fi: ['Ostohinta', 'Kate'],
  el: ['Τιμή αγοράς', 'Περιθώριο κέρδους'],
  hu: ['Beszerzési ár', 'Árrés'],
};

const NET_COST_HEADERS: typeof COST_HEADERS = {
  pl: ['Cena zakupu bez VAT', 'Marża bez VAT'],
  uk: ['Закупівельна ціна без VAT', 'Маржа без VAT'],
  ru: ['Закупочная цена без VAT', 'Маржа без VAT'],
  en: ['Purchase price without VAT', 'Margin without VAT'],
  lt: ['Pirkimo kaina be PVM', 'Marža be PVM'],
  de: ['Einkaufspreis ohne MwSt.', 'Marge ohne MwSt.'],
  fr: ['Prix d’achat HT', 'Marge HT'],
  es: ['Precio de compra sin IVA', 'Margen sin IVA'],
  it: ['Prezzo di acquisto senza IVA', 'Margine senza IVA'],
  pt: ['Preço de compra sem IVA', 'Margem sem IVA'],
  lv: ['Iepirkuma cena bez PVN', 'Bruto peļņa bez PVN'],
  et: ['Ostuhind käibemaksuta', 'Marginaal käibemaksuta'],
  cs: ['Nákupní cena bez DPH', 'Marže bez DPH'],
  sk: ['Nákupná cena bez DPH', 'Marža bez DPH'],
  nl: ['Inkoopprijs zonder btw', 'Marge zonder btw'],
  ro: ['Preț de achiziție fără TVA', 'Marjă fără TVA'],
  bg: ['Покупна цена без ДДС', 'Марж без ДДС'],
  hr: ['Nabavna cijena bez PDV-a', 'Marža bez PDV-a'],
  sl: ['Nabavna cena brez DDV', 'Marža brez DDV'],
  da: ['Købspris uden moms', 'Avance uden moms'],
  sv: ['Inköpspris exkl. moms', 'Marginal exkl. moms'],
  fi: ['Ostohinta ilman ALV:a', 'Kate ilman ALV:a'],
  el: ['Τιμή αγοράς χωρίς ΦΠΑ', 'Περιθώριο κέρδους χωρίς ΦΠΑ'],
  hu: ['Beszerzési ár áfa nélkül', 'Árrés áfa nélkül'],
};

const HEADERS: Record<CsvLocale, { header: Header; total: string }> = {
  pl: {
    header: ['Data', 'Godzina', 'Specjalista', 'Produkt', 'Ilość', 'Cena', 'Wartość'],
    total: 'Razem',
  },
  uk: {
    header: ['Дата', 'Час', 'Спеціаліст', 'Товар', 'Кількість', 'Ціна', 'Сума'],
    total: 'Разом',
  },
  ru: {
    header: ['Дата', 'Время', 'Специалист', 'Товар', 'Количество', 'Цена', 'Сумма'],
    total: 'Итого',
  },
  en: {
    header: ['Date', 'Time', 'Specialist', 'Product', 'Quantity', 'Price', 'Total'],
    total: 'Total',
  },
  lt: {
    header: ['Data', 'Laikas', 'Specialistas', 'Prekė', 'Kiekis', 'Kaina', 'Suma'],
    total: 'Iš viso',
  },
  de: {
    header: ['Datum', 'Uhrzeit', 'Fachkraft', 'Produkt', 'Menge', 'Preis', 'Summe'],
    total: 'Gesamt',
  },
  fr: {
    header: ['Date', 'Heure', 'Spécialiste', 'Produit', 'Quantité', 'Prix', 'Montant'],
    total: 'Total',
  },
  es: {
    header: ['Fecha', 'Hora', 'Especialista', 'Producto', 'Cantidad', 'Precio', 'Importe'],
    total: 'Total',
  },
  it: {
    header: ['Data', 'Ora', 'Specialista', 'Prodotto', 'Quantità', 'Prezzo', 'Importo'],
    total: 'Totale',
  },
  pt: {
    header: ['Data', 'Hora', 'Especialista', 'Produto', 'Quantidade', 'Preço', 'Valor'],
    total: 'Total',
  },
  lv: {
    header: ['Datums', 'Laiks', 'Speciālists', 'Prece', 'Daudzums', 'Cena', 'Summa'],
    total: 'Kopā',
  },
  et: {
    header: ['Kuupäev', 'Kellaaeg', 'Spetsialist', 'Toode', 'Kogus', 'Hind', 'Summa'],
    total: 'Kokku',
  },
  cs: {
    header: ['Datum', 'Čas', 'Specialista', 'Produkt', 'Množství', 'Cena', 'Částka'],
    total: 'Celkem',
  },
  sk: {
    header: ['Dátum', 'Čas', 'Špecialista', 'Produkt', 'Množstvo', 'Cena', 'Suma'],
    total: 'Spolu',
  },
  nl: {
    header: ['Datum', 'Tijd', 'Specialist', 'Product', 'Aantal', 'Prijs', 'Bedrag'],
    total: 'Totaal',
  },
  ro: {
    header: ['Dată', 'Oră', 'Specialist', 'Produs', 'Cantitate', 'Preț', 'Valoare'],
    total: 'Total',
  },
  bg: {
    header: ['Дата', 'Час', 'Специалист', 'Продукт', 'Количество', 'Цена', 'Стойност'],
    total: 'Общо',
  },
  hr: {
    header: ['Datum', 'Vrijeme', 'Djelatnik', 'Proizvod', 'Količina', 'Cijena', 'Iznos'],
    total: 'Ukupno',
  },
  sl: {
    header: ['Datum', 'Ura', 'Izvajalec', 'Izdelek', 'Količina', 'Cena', 'Vrednost'],
    total: 'Skupaj',
  },
  da: {
    header: ['Dato', 'Tidspunkt', 'Behandler', 'Vare', 'Antal', 'Pris', 'Beløb'],
    total: 'I alt',
  },
  sv: {
    header: ['Datum', 'Tid', 'Specialist', 'Produkt', 'Antal', 'Pris', 'Belopp'],
    total: 'Totalt',
  },
  fi: {
    header: ['Päivä', 'Kellonaika', 'Tekijä', 'Tuote', 'Määrä', 'Hinta', 'Summa'],
    total: 'Yhteensä',
  },
  el: {
    header: ['Ημερομηνία', 'Ώρα', 'Ειδικός', 'Προϊόν', 'Ποσότητα', 'Τιμή', 'Αξία'],
    total: 'Σύνολο',
  },
  hu: {
    header: ['Dátum', 'Idő', 'Szakember', 'Termék', 'Mennyiség', 'Ár', 'Érték'],
    total: 'Összesen',
  },
};

const COUNTER: Record<CsvLocale, { header: string; methods: Record<PaymentMethod, string> }> = {
  pl: {
    header: 'Sprzedaż bez wizyty',
    methods: { cash: 'Gotówka', card: 'Karta', blik: 'BLIK', transfer: 'Przelew', other: 'Inny' },
  },
  uk: {
    header: 'Продаж без візиту',
    methods: {
      cash: 'Готівка',
      card: 'Картка',
      blik: 'BLIK',
      transfer: 'Переказ',
      other: 'Інший',
    },
  },
  ru: {
    header: 'Продажа без визита',
    methods: {
      cash: 'Наличные',
      card: 'Карта',
      blik: 'BLIK',
      transfer: 'Перевод',
      other: 'Другой',
    },
  },
  en: {
    header: 'Sold without a visit',
    methods: { cash: 'Cash', card: 'Card', blik: 'BLIK', transfer: 'Transfer', other: 'Other' },
  },
  lt: {
    header: 'Parduota be vizito',
    methods: {
      cash: 'Grynieji',
      card: 'Kortelė',
      blik: 'BLIK',
      transfer: 'Pavedimas',
      other: 'Kita',
    },
  },
  de: {
    header: 'Verkauf ohne Termin',
    methods: { cash: 'Bar', card: 'Karte', blik: 'BLIK', transfer: 'Überweisung', other: 'Andere' },
  },
  fr: {
    header: 'Vente sans rendez-vous',
    methods: { cash: 'Espèces', card: 'Carte', blik: 'BLIK', transfer: 'Virement', other: 'Autre' },
  },
  es: {
    header: 'Venta sin cita',
    methods: {
      cash: 'Efectivo',
      card: 'Tarjeta',
      blik: 'BLIK',
      transfer: 'Transferencia',
      other: 'Otra',
    },
  },
  it: {
    header: 'Vendita senza appuntamento',
    methods: {
      cash: 'Contanti',
      card: 'Carta',
      blik: 'BLIK',
      transfer: 'Bonifico',
      other: 'Altro',
    },
  },
  pt: {
    header: 'Venda sem marcação',
    methods: {
      cash: 'Dinheiro',
      card: 'Cartão',
      blik: 'BLIK',
      transfer: 'Transferência',
      other: 'Outra',
    },
  },
  lv: {
    header: 'Pārdots bez vizītes',
    methods: {
      cash: 'Skaidra nauda',
      card: 'Karte',
      blik: 'BLIK',
      transfer: 'Pārskaitījums',
      other: 'Cits',
    },
  },
  et: {
    header: 'Visiidita müük',
    methods: { cash: 'Sularaha', card: 'Kaart', blik: 'BLIK', transfer: 'Ülekanne', other: 'Muu' },
  },
  cs: {
    header: 'Prodej bez návštěvy',
    methods: { cash: 'Hotovost', card: 'Karta', blik: 'BLIK', transfer: 'Převod', other: 'Jiný' },
  },
  sk: {
    header: 'Predaj bez návštevy',
    methods: { cash: 'Hotovosť', card: 'Karta', blik: 'BLIK', transfer: 'Prevod', other: 'Iné' },
  },
  nl: {
    header: 'Verkoop zonder afspraak',
    methods: {
      cash: 'Contant',
      card: 'Pin',
      blik: 'BLIK',
      transfer: 'Overschrijving',
      other: 'Anders',
    },
  },
  ro: {
    header: 'Vânzare fără programare',
    methods: {
      cash: 'Numerar',
      card: 'Card',
      blik: 'BLIK',
      transfer: 'Transfer bancar',
      other: 'Alta',
    },
  },
  bg: {
    header: 'Продажба без посещение',
    methods: {
      cash: 'В брой',
      card: 'Карта',
      blik: 'BLIK',
      transfer: 'Банков превод',
      other: 'Друг',
    },
  },
  hr: {
    header: 'Prodaja bez termina',
    methods: {
      cash: 'Gotovina',
      card: 'Kartica',
      blik: 'BLIK',
      transfer: 'Bankovni prijenos',
      other: 'Drugo',
    },
  },
  sl: {
    header: 'Prodaja brez termina',
    methods: {
      cash: 'Gotovina',
      card: 'Kartica',
      blik: 'BLIK',
      transfer: 'Nakazilo',
      other: 'Drugo',
    },
  },
  da: {
    header: 'Salg uden tid',
    methods: {
      cash: 'Kontant',
      card: 'Kort',
      blik: 'BLIK',
      transfer: 'Overførsel',
      other: 'Andet',
    },
  },
  sv: {
    header: 'Försäljning utan besök',
    methods: {
      cash: 'Kontant',
      card: 'Kort',
      blik: 'BLIK',
      transfer: 'Överföring',
      other: 'Annat',
    },
  },
  fi: {
    header: 'Myynti ilman käyntiä',
    methods: {
      cash: 'Käteinen',
      card: 'Kortti',
      blik: 'BLIK',
      transfer: 'Tilisiirto',
      other: 'Muu',
    },
  },
  el: {
    header: 'Πωλήσεις χωρίς ραντεβού',
    methods: { cash: 'Μετρητά', card: 'Κάρτα', blik: 'BLIK', transfer: 'Έμβασμα', other: 'Άλλο' },
  },
  hu: {
    header: 'Eladás időpont nélkül',
    methods: {
      cash: 'Készpénz',
      card: 'Kártya',
      blik: 'BLIK',
      transfer: 'Átutalás',
      other: 'Egyéb',
    },
  },
};

export function productsCsv(lines: ProductsCsvLine[], locale: CsvLocale, withCost = false): string {
  const t = HEADERS[locale];
  const costHeaders = lines.some((l) => l.vatGrosze) ? NET_COST_HEADERS : COST_HEADERS;
  // Only files with counter sales have the column, so the others stay as accountants know them.
  const withCounter = lines.some((l) => l.counterMethod);
  const withTax = lines.some((l) => l.salesTaxGrosze !== undefined);
  const out = [
    [
      ...t.header,
      ...(withCost ? costHeaders[locale] : []),
      ...(withCounter ? [COUNTER[locale].header] : []),
      ...(withTax ? [SALES_TAX[locale]] : []),
    ]
      .map(cell)
      .join(';'),
  ];
  let quantity = 0;
  let total = 0;
  let tax = 0;
  let margin: number | null = null;
  for (const l of lines) {
    const sum = l.quantity * l.unitPriceGrosze;
    quantity += l.quantity;
    total += sum;
    tax += l.salesTaxGrosze ?? 0;
    const lineMargin =
      l.unitCostGrosze === null ? null : sum - l.vatGrosze - l.quantity * l.unitCostGrosze;
    if (lineMargin !== null) margin = (margin ?? 0) + lineMargin;
    out.push(
      [
        l.date,
        l.time,
        reportTextCell(l.staff),
        reportTextCell(l.product),
        String(l.quantity),
        amount(l.unitPriceGrosze, locale),
        amount(sum, locale),
        ...(withCost
          ? [
              l.unitCostGrosze === null ? '' : amount(l.unitCostGrosze, locale),
              lineMargin === null ? '' : amount(lineMargin, locale),
            ]
          : []),
        ...(withCounter
          ? [
              cell(
                [
                  l.counterVoucher ? paidWithVoucher(locale) : '',
                  l.counterMethod && !(l.counterVoucher && l.counterMethod === 'other')
                    ? COUNTER[locale].methods[l.counterMethod]
                    : '',
                ]
                  .filter(Boolean)
                  .join(' + '),
              ),
            ]
          : []),
        ...(withTax ? [amount(l.salesTaxGrosze ?? 0, locale)] : []),
      ].join(';'),
    );
  }
  out.push(
    [
      cell(t.total),
      '',
      '',
      '',
      String(quantity),
      '',
      amount(total, locale),
      ...(withCost ? ['', margin === null ? '' : amount(margin, locale)] : []),
      ...(withCounter ? [''] : []),
      ...(withTax ? [amount(tax, locale)] : []),
    ].join(';'),
  );
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
