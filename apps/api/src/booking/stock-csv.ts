/**
 * Task 436: "CSV stanu magazynowego" — the salon's products with what is in stock, for ordering
 * from the supplier: product, price, sold or not, pieces in stock, the number at which it runs
 * out ("Kończy się przy") and whether to order it ("Do zamówienia" — a sold product that has run
 * low or out, the same products the "Kończą się" line of "Produkty" lists). Same file
 * format as the other CSVs (task 30): UTF-8 with a byte order mark, ";" between the columns, a
 * decimal comma (point for en). An empty cell where the salon does not count the pieces.
 * Task 450: the last column is the purchase price ("Cena zakupu"), empty when not written — the
 * file is only for owners and managers.
 * Task 462: then the supplier ("Dostawca"), empty when not written.
 * Task 469: then how many pieces were sold at the visits of the last 30 days ("Sprzedano w 30
 * dni"), so the owner sees how many to order.
 * Task 523: last, the barcode ("Kod kreskowy"), empty when not written — to order by EAN.
 */

import { amount, cell, type CsvLocale } from '../reports/visits-csv';

export interface StockCsvLine {
  name: string;
  priceGrosze: number;
  active: boolean;
  stockQuantity: number | null;
  freeQuantity?: number | null;
  lowStockAt: number | null;
  lowStock: boolean;
  purchasePriceGrosze: number | null;
  supplier: string | null;
  sold30Days: number;
  barcode: string | null;
}

type Header = [
  product: string,
  price: string,
  sold: string,
  inStock: string,
  lowStockAt: string,
  toOrder: string,
  purchasePrice: string,
  supplier: string,
  sold30Days: string,
  barcode: string,
];

const TEXTS: Record<CsvLocale, { header: Header; yes: string; no: string }> = {
  pl: {
    header: [
      'Produkt',
      'Cena',
      'Sprzedajemy',
      'W magazynie',
      'Kończy się przy',
      'Do zamówienia',
      'Cena zakupu',
      'Dostawca',
      'Sprzedano w 30 dni',
      'Kod kreskowy',
    ],
    yes: 'tak',
    no: 'nie',
  },
  uk: {
    header: [
      'Товар',
      'Ціна',
      'Продаємо',
      'На складі',
      'Закінчується при',
      'Замовити',
      'Закупівельна ціна',
      'Постачальник',
      'Продано за 30 днів',
      'Штрихкод',
    ],
    yes: 'так',
    no: 'ні',
  },
  ru: {
    header: [
      'Товар',
      'Цена',
      'Продаём',
      'На складе',
      'Заканчивается при',
      'Заказать',
      'Закупочная цена',
      'Поставщик',
      'Продано за 30 дней',
      'Штрихкод',
    ],
    yes: 'да',
    no: 'нет',
  },
  en: {
    header: [
      'Product',
      'Price',
      'Sold',
      'In stock',
      'Runs low at',
      'To order',
      'Purchase price',
      'Supplier',
      'Sold in 30 days',
      'Barcode',
    ],
    yes: 'yes',
    no: 'no',
  },
  lt: {
    header: [
      'Produktas',
      'Kaina',
      'Parduodame',
      'Sandėlyje',
      'Baigiasi, kai lieka',
      'Užsakyti',
      'Pirkimo kaina',
      'Tiekėjas',
      'Parduota per 30 dienų',
      'Brūkšninis kodas',
    ],
    yes: 'taip',
    no: 'ne',
  },
  de: {
    header: [
      'Produkt',
      'Preis',
      'Im Verkauf',
      'Auf Lager',
      'Knapp ab',
      'Nachbestellen',
      'Einkaufspreis',
      'Lieferant',
      'Verkauft in 30 Tagen',
      'Barcode',
    ],
    yes: 'ja',
    no: 'nein',
  },
  fr: {
    header: [
      'Produit',
      'Prix',
      'En vente',
      'En stock',
      'Seuil bas',
      'À commander',
      'Prix d’achat',
      'Fournisseur',
      'Vendu en 30 jours',
      'Code-barres',
    ],
    yes: 'oui',
    no: 'non',
  },
  es: {
    header: [
      'Producto',
      'Precio',
      'En venta',
      'En stock',
      'Stock bajo a partir de',
      'Por pedir',
      'Precio de compra',
      'Proveedor',
      'Vendido en 30 días',
      'Código de barras',
    ],
    yes: 'sí',
    no: 'no',
  },
  it: {
    header: [
      'Prodotto',
      'Prezzo',
      'In vendita',
      'In magazzino',
      'In esaurimento a',
      'Da ordinare',
      'Prezzo di acquisto',
      'Fornitore',
      'Venduti in 30 giorni',
      'Codice a barre',
    ],
    yes: 'sì',
    no: 'no',
  },
  pt: {
    header: [
      'Produto',
      'Preço',
      'À venda',
      'Em stock',
      'Stock baixo a partir de',
      'A encomendar',
      'Preço de compra',
      'Fornecedor',
      'Vendido em 30 dias',
      'Código de barras',
    ],
    yes: 'sim',
    no: 'não',
  },
  lv: {
    header: [
      'Prece',
      'Cena',
      'Pārdošanā',
      'Noliktavā',
      'Maz atlicis no',
      'Jāpasūta',
      'Iepirkuma cena',
      'Piegādātājs',
      'Pārdots 30 dienās',
      'Svītrkods',
    ],
    yes: 'jā',
    no: 'nē',
  },
  et: {
    header: [
      'Toode',
      'Hind',
      'Müügil',
      'Laos',
      'Lõppemas alates',
      'Tellida',
      'Ostuhind',
      'Tarnija',
      'Müüdud 30 päevaga',
      'Vöötkood',
    ],
    yes: 'jah',
    no: 'ei',
  },
  cs: {
    header: [
      'Produkt',
      'Cena',
      'V prodeji',
      'Na skladě',
      'Dochází při',
      'K objednání',
      'Nákupní cena',
      'Dodavatel',
      'Prodáno za 30 dní',
      'Čárový kód',
    ],
    yes: 'ano',
    no: 'ne',
  },
  sk: {
    header: [
      'Produkt',
      'Cena',
      'V predaji',
      'Na sklade',
      'Dochádza pri',
      'Na objednanie',
      'Nákupná cena',
      'Dodávateľ',
      'Predané za 30 dní',
      'Čiarový kód',
    ],
    yes: 'áno',
    no: 'nie',
  },
  nl: {
    header: [
      'Product',
      'Prijs',
      'Te koop',
      'Op voorraad',
      'Bijna op bij',
      'Te bestellen',
      'Inkoopprijs',
      'Leverancier',
      'Verkocht in 30 dagen',
      'Barcode',
    ],
    yes: 'ja',
    no: 'nee',
  },
  ro: {
    header: [
      'Produs',
      'Preț',
      'În vânzare',
      'În stoc',
      'Pe terminate la',
      'De comandat',
      'Preț de achiziție',
      'Furnizor',
      'Vândute în 30 de zile',
      'Cod de bare',
    ],
    yes: 'da',
    no: 'nu',
  },
  bg: {
    header: [
      'Продукт',
      'Цена',
      'В продажба',
      'В склада',
      'На изчерпване при',
      'За поръчка',
      'Покупна цена',
      'Доставчик',
      'Продадени за 30 дни',
      'Баркод',
    ],
    yes: 'да',
    no: 'не',
  },
  hr: {
    header: [
      'Proizvod',
      'Cijena',
      'U prodaji',
      'Na zalihi',
      'Pri kraju kod',
      'Za naručiti',
      'Nabavna cijena',
      'Dobavljač',
      'Prodano u 30 dana',
      'Barkod',
    ],
    yes: 'da',
    no: 'ne',
  },
  sl: {
    header: [
      'Izdelek',
      'Cena',
      'V prodaji',
      'Na zalogi',
      'Pohaja pri',
      'Za naročilo',
      'Nabavna cena',
      'Dobavitelj',
      'Prodano v 30 dneh',
      'Črtna koda',
    ],
    yes: 'da',
    no: 'ne',
  },
  da: {
    header: [
      'Vare',
      'Pris',
      'Sælges',
      'På lager',
      'Advar ved',
      'Skal bestilles',
      'Købspris',
      'Leverandør',
      'Solgt på 30 dage',
      'Stregkode',
    ],
    yes: 'ja',
    no: 'nej',
  },
  sv: {
    header: [
      'Produkt',
      'Pris',
      'Säljs',
      'I lager',
      'Snart slut vid',
      'Att beställa',
      'Inköpspris',
      'Leverantör',
      'Sålt på 30 dagar',
      'Streckkod',
    ],
    yes: 'ja',
    no: 'nej',
  },
  fi: {
    header: [
      'Tuote',
      'Hinta',
      'Myynnissä',
      'Varastossa',
      'Vähissä, kun jäljellä',
      'Tilattava',
      'Ostohinta',
      'Toimittaja',
      'Myyty 30 päivässä',
      'Viivakoodi',
    ],
    yes: 'kyllä',
    no: 'ei',
  },
  el: {
    header: [
      'Προϊόν',
      'Τιμή',
      'Προς πώληση',
      'Σε απόθεμα',
      'Χαμηλό απόθεμα από',
      'Προς παραγγελία',
      'Τιμή αγοράς',
      'Προμηθευτής',
      'Πωλήσεις 30 ημερών',
      'Barcode',
    ],
    yes: 'ναι',
    no: 'όχι',
  },
  hu: {
    header: [
      'Termék',
      'Ár',
      'Eladó',
      'Készleten',
      'Fogyóban ennyinél',
      'Rendelendő',
      'Beszerzési ár',
      'Beszállító',
      '30 nap alatt eladva',
      'Vonalkód',
    ],
    yes: 'igen',
    no: 'nem',
  },
};

// Some spreadsheet imports also split on commas. Keep fragments such as ",=1+1,"
// inside the text field without double-quoting cells already escaped by cell().
function stockText(value: string): string {
  const escaped = cell(value);
  return escaped.includes(',') && !escaped.startsWith('"') ? `"${escaped}"` : escaped;
}

const count = (n: number | null): string => (n === null ? '' : String(n));

/** Task 436: a sold product that has run low or out — the "Do zamówienia" column. */
export const toOrder = (l: StockCsvLine): boolean =>
  l.active && (l.lowStock || (l.freeQuantity ?? l.stockQuantity) === 0);

export function stockCsv(lines: StockCsvLine[], locale: CsvLocale): string {
  const t = TEXTS[locale];
  const out = [t.header.map(cell).join(';')];
  for (const l of lines) {
    out.push(
      [
        stockText(l.name),
        amount(l.priceGrosze, locale),
        l.active ? t.yes : t.no,
        count(l.stockQuantity),
        count(l.lowStockAt),
        toOrder(l) ? t.yes : t.no,
        l.purchasePriceGrosze === null ? '' : amount(l.purchasePriceGrosze, locale),
        l.supplier === null ? '' : stockText(l.supplier),
        String(l.sold30Days),
        l.barcode === null ? '' : cell(l.barcode),
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
