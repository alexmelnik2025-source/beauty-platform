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
} satisfies Record<Locale, { details: string; total: string }>;
