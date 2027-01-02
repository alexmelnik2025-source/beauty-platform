/**
 * Task 454: "CSV historii magazynu" — every change of the pieces in stock in a period, for the
 * salon's accountant or a stocktaking: when, the product, what happened (sold at a visit, sale
 * removed, delivery, changed by hand, write-off), plus or minus pieces, pieces after it, who did it
 * and the reason of a write-off. Same file format as the other CSVs (task 30): UTF-8 with a byte
 * order mark, ";" between the columns. No client data at all. Only for owners and managers.
 */

import { cell, reportTextCell, type CsvLocale } from './visits-csv';

export type StockHistoryKind =
  'sale' | 'sale_removed' | 'delivery' | 'correction' | 'write_off' | 'stocktake';

export interface StockHistoryCsvLine {
  /** The change's date and time in the salon's own time. */
  date: string;
  time: string;
  product: string;
  kind: StockHistoryKind;
  change: number;
  /** null = the salon stopped counting the pieces. */
  quantityAfter: number | null;
  byName: string | null;
  note: string | null;
}

type Header = [
  date: string,
  time: string,
  product: string,
  what: string,
  change: string,
  after: string,
  who: string,
  reason: string,
];

const TEXTS: Record<CsvLocale, { header: Header; kinds: Record<StockHistoryKind, string> }> = {
  pl: {
    header: ['Data', 'Godzina', 'Produkt', 'Zmiana', 'Sztuk', 'Stan po', 'Kto', 'Powód'],
    kinds: {
      sale: 'Sprzedaż',
      sale_removed: 'Sprzedaż usunięta',
      delivery: 'Dostawa',
      correction: 'Zmiana ręczna',
      write_off: 'Odpis',
      stocktake: 'Inwentaryzacja',
    },
  },
  uk: {
    header: ['Дата', 'Час', 'Товар', 'Зміна', 'Штук', 'Залишок після', 'Хто', 'Причина'],
    kinds: {
      sale: 'Продаж',
      sale_removed: 'Продаж видалено',
      delivery: 'Поставка',
      correction: 'Зміна вручну',
      write_off: 'Списання',
      stocktake: 'Інвентаризація',
    },
  },
  ru: {
    header: ['Дата', 'Время', 'Товар', 'Изменение', 'Штук', 'Остаток после', 'Кто', 'Причина'],
    kinds: {
      sale: 'Продажа',
      sale_removed: 'Продажа удалена',
      delivery: 'Поставка',
      correction: 'Изменение вручную',
      write_off: 'Списание',
      stocktake: 'Инвентаризация',
    },
  },
  en: {
    header: ['Date', 'Time', 'Product', 'Change', 'Pieces', 'In stock after', 'By', 'Reason'],
    kinds: {
      sale: 'Sale',
      sale_removed: 'Sale removed',
      delivery: 'Delivery',
      correction: 'Changed by hand',
      write_off: 'Write-off',
      stocktake: 'Stocktake',
    },
  },
  lt: {
    header: [
      'Data',
      'Laikas',
      'Produktas',
      'Pakeitimas',
      'Vienetai',
      'Likutis po to',
      'Kas',
      'Priežastis',
    ],
    kinds: {
      sale: 'Pardavimas',
      sale_removed: 'Pardavimas pašalintas',
      delivery: 'Pristatymas',
      correction: 'Pakeista rankiniu būdu',
      write_off: 'Nurašymas',
      stocktake: 'Inventorizacija',
    },
  },
  de: {
    header: ['Datum', 'Uhrzeit', 'Produkt', 'Änderung', 'Stück', 'Bestand danach', 'Wer', 'Grund'],
    kinds: {
      sale: 'Verkauf',
      sale_removed: 'Verkauf entfernt',
      delivery: 'Lieferung',
      correction: 'Manuelle Änderung',
      write_off: 'Abschreibung',
      stocktake: 'Inventur',
    },
  },
  fr: {
    header: ['Date', 'Heure', 'Produit', 'Mouvement', 'Pièces', 'Stock après', 'Par', 'Motif'],
    kinds: {
      sale: 'Vente',
      sale_removed: 'Vente supprimée',
      delivery: 'Livraison',
      correction: 'Modification manuelle',
      write_off: 'Sortie pour perte',
      stocktake: 'Inventaire',
    },
  },
  es: {
    header: ['Fecha', 'Hora', 'Producto', 'Cambio', 'Unidades', 'Stock después', 'Quién', 'Motivo'],
    kinds: {
      sale: 'Venta',
      sale_removed: 'Venta eliminada',
      delivery: 'Entrega',
      correction: 'Cambio manual',
      write_off: 'Baja',
      stocktake: 'Inventario',
    },
  },
  it: {
    header: ['Data', 'Ora', 'Prodotto', 'Movimento', 'Pezzi', 'Giacenza dopo', 'Chi', 'Motivo'],
    kinds: {
      sale: 'Vendita',
      sale_removed: 'Vendita eliminata',
      delivery: 'Consegna',
      correction: 'Modifica manuale',
      write_off: 'Scarico',
      stocktake: 'Inventario',
    },
  },
  pt: {
    header: ['Data', 'Hora', 'Produto', 'Alteração', 'Unidades', 'Stock depois', 'Quem', 'Motivo'],
    kinds: {
      sale: 'Venda',
      sale_removed: 'Venda removida',
      delivery: 'Entrega',
      correction: 'Alteração manual',
      write_off: 'Abate',
      stocktake: 'Inventário',
    },
  },
  lv: {
    header: ['Datums', 'Laiks', 'Prece', 'Izmaiņa', 'Gabali', 'Atlikums pēc', 'Kas', 'Iemesls'],
    kinds: {
      sale: 'Pārdošana',
      sale_removed: 'Pārdošana dzēsta',
      delivery: 'Piegāde',
      correction: 'Manuāla izmaiņa',
      write_off: 'Norakstīšana',
      stocktake: 'Inventarizācija',
    },
  },
  et: {
    header: [
      'Kuupäev',
      'Kellaaeg',
      'Toode',
      'Muudatus',
      'Tükke',
      'Laoseis pärast',
      'Kes',
      'Põhjus',
    ],
    kinds: {
      sale: 'Müük',
      sale_removed: 'Müük eemaldatud',
      delivery: 'Tarne',
      correction: 'Käsitsi muudatus',
      write_off: 'Mahakandmine',
      stocktake: 'Inventuur',
    },
  },
  cs: {
    header: ['Datum', 'Čas', 'Produkt', 'Změna', 'Kusy', 'Stav poté', 'Kdo', 'Důvod'],
    kinds: {
      sale: 'Prodej',
      sale_removed: 'Prodej odstraněn',
      delivery: 'Dodávka',
      correction: 'Ruční změna',
      write_off: 'Odpis',
      stocktake: 'Inventura',
    },
  },
  sk: {
    header: ['Dátum', 'Čas', 'Produkt', 'Zmena', 'Kusy', 'Stav po zmene', 'Kto', 'Dôvod'],
    kinds: {
      sale: 'Predaj',
      sale_removed: 'Predaj odstránený',
      delivery: 'Dodávka',
      correction: 'Ručná zmena',
      write_off: 'Odpis',
      stocktake: 'Inventúra',
    },
  },
  nl: {
    header: ['Datum', 'Tijd', 'Product', 'Wijziging', 'Stuks', 'Voorraad daarna', 'Wie', 'Reden'],
    kinds: {
      sale: 'Verkoop',
      sale_removed: 'Verkoop verwijderd',
      delivery: 'Levering',
      correction: 'Handmatig gewijzigd',
      write_off: 'Afboeking',
      stocktake: 'Inventarisatie',
    },
  },
  ro: {
    header: ['Dată', 'Oră', 'Produs', 'Modificare', 'Bucăți', 'Stoc după', 'Cine', 'Motiv'],
    kinds: {
      sale: 'Vânzare',
      sale_removed: 'Vânzare ștearsă',
      delivery: 'Recepție',
      correction: 'Modificare manuală',
      write_off: 'Scoatere din stoc',
      stocktake: 'Inventar',
    },
  },
  bg: {
    header: ['Дата', 'Час', 'Продукт', 'Промяна', 'Брой', 'Наличност след', 'Кой', 'Причина'],
    kinds: {
      sale: 'Продажба',
      sale_removed: 'Премахната продажба',
      delivery: 'Доставка',
      correction: 'Ръчна промяна',
      write_off: 'Отписване',
      stocktake: 'Инвентаризация',
    },
  },
  hr: {
    header: ['Datum', 'Vrijeme', 'Proizvod', 'Promjena', 'Komada', 'Stanje nakon', 'Tko', 'Razlog'],
    kinds: {
      sale: 'Prodaja',
      sale_removed: 'Prodaja uklonjena',
      delivery: 'Isporuka',
      correction: 'Ručna promjena',
      write_off: 'Otpis',
      stocktake: 'Inventura',
    },
  },
  sl: {
    header: ['Datum', 'Ura', 'Izdelek', 'Sprememba', 'Kosi', 'Zaloga potem', 'Kdo', 'Razlog'],
    kinds: {
      sale: 'Prodaja',
      sale_removed: 'Prodaja odstranjena',
      delivery: 'Dobava',
      correction: 'Ročna sprememba',
      write_off: 'Odpis',
      stocktake: 'Inventura',
    },
  },
  da: {
    header: ['Dato', 'Tidspunkt', 'Vare', 'Ændring', 'Stk.', 'Lager efter', 'Hvem', 'Årsag'],
    kinds: {
      sale: 'Salg',
      sale_removed: 'Salg fjernet',
      delivery: 'Levering',
      correction: 'Rettet manuelt',
      write_off: 'Afskrivning',
      stocktake: 'Optælling',
    },
  },
  sv: {
    header: ['Datum', 'Tid', 'Produkt', 'Ändring', 'Antal', 'I lager efter', 'Vem', 'Orsak'],
    kinds: {
      sale: 'Försäljning',
      sale_removed: 'Försäljning borttagen',
      delivery: 'Leverans',
      correction: 'Manuell ändring',
      write_off: 'Avskrivning',
      stocktake: 'Inventering',
    },
  },
  fi: {
    header: ['Päivä', 'Kellonaika', 'Tuote', 'Muutos', 'Kpl', 'Saldo jälkeen', 'Kuka', 'Syy'],
    kinds: {
      sale: 'Myynti',
      sale_removed: 'Myynti poistettu',
      delivery: 'Saapunut erä',
      correction: 'Muutettu käsin',
      write_off: 'Poisto',
      stocktake: 'Inventaario',
    },
  },
  el: {
    header: ['Ημερομηνία', 'Ώρα', 'Προϊόν', 'Αλλαγή', 'Τεμάχια', 'Απόθεμα μετά', 'Ποιος', 'Λόγος'],
    kinds: {
      sale: 'Πώληση',
      sale_removed: 'Διαγραφή πώλησης',
      delivery: 'Παραλαβή εμπορευμάτων',
      correction: 'Χειροκίνητη αλλαγή',
      write_off: 'Διαγραφή αποθέματος',
      stocktake: 'Απογραφή',
    },
  },
  hu: {
    header: ['Dátum', 'Idő', 'Termék', 'Változás', 'Darab', 'Készlet utána', 'Ki', 'Ok'],
    kinds: {
      sale: 'Eladás',
      sale_removed: 'Eladás törölve',
      delivery: 'Bevételezés',
      correction: 'Kézi módosítás',
      write_off: 'Selejtezés',
      stocktake: 'Leltár',
    },
  },
};

export function stockHistoryCsv(lines: StockHistoryCsvLine[], locale: CsvLocale): string {
  const t = TEXTS[locale];
  const out = [t.header.map(cell).join(';')];
  for (const l of lines) {
    out.push(
      [
        l.date,
        l.time,
        reportTextCell(l.product),
        cell(t.kinds[l.kind]),
        l.change > 0 ? `+${l.change}` : String(l.change),
        l.quantityAfter === null ? '' : String(l.quantityAfter),
        reportTextCell(l.byName ?? ''),
        reportTextCell(l.note ?? ''),
      ].join(';'),
    );
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
