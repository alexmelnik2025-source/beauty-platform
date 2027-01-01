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
