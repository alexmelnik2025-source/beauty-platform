import type { Locale } from '../api';

export const shippingSummary = {
  pl: { details: 'Szczegóły kwoty', total: 'Razem z dostawą {price}' },
  en: { details: 'Price details', total: 'Total with delivery {price}' },
  uk: { details: 'Деталі суми', total: 'Разом із доставкою {price}' },
  ru: { details: 'Детали суммы', total: 'Итого с доставкой {price}' },
  tr: { details: 'Fiyat ayrıntıları', total: 'Teslimat dahil toplam {price}' },
  sq: { details: 'Detajet e çmimit', total: 'Gjithsej me dërgesën {price}' },
  lt: {
    details: 'Sumos informacija',
    total: 'Iš viso su pristatymu {price}',
  },
  de: {
    details: 'Preisdetails',
    total: 'Gesamt mit Lieferung {price}',
  },
  fr: {
    details: 'Détail du montant',
    total: 'Total avec livraison {price}',
  },
  es: {
    details: 'Detalle del importe',
    total: 'Total con envío {price}',
  },
  it: {
    details: 'Dettagli dell’importo',
    total: 'Totale con consegna {price}',
  },
  pt: {
    details: 'Detalhes do valor',
    total: 'Total com entrega {price}',
  },
  lv: { details: 'Summas detaļas', total: 'Kopā ar piegādi {price}' },
  et: { details: 'Summa üksikasjad', total: 'Kokku koos tarnega {price}' },
  cs: { details: 'Podrobnosti ceny', total: 'Celkem s doručením {price}' },
  sk: { details: 'Podrobnosti o cene', total: 'Spolu s doručením {price}' },
  nl: { details: 'Prijsdetails', total: 'Totaal met bezorging {price}' },
  ro: { details: 'Detaliile sumei', total: 'Total cu livrare {price}' },
  bg: { details: 'Подробности за сумата', total: 'Общо с доставка {price}' },
  hr: { details: 'Detalji iznosa', total: 'Ukupno s dostavom {price}' },
  sl: { details: 'Podrobnosti zneska', total: 'Skupaj z dostavo {price}' },
  da: { details: 'Prisdetaljer', total: 'I alt med levering {price}' },
  sv: { details: 'Prisdetaljer', total: 'Totalt med leverans {price}' },
  fi: { details: 'Hinnan erittely', total: 'Yhteensä toimituksineen {price}' },
  el: { details: 'Ανάλυση ποσού', total: 'Σύνολο με παράδοση {price}' },
  hu: { details: 'Az összeg részletei', total: 'Összesen szállítással: {price}' },
} satisfies Record<Locale, { details: string; total: string }>;
