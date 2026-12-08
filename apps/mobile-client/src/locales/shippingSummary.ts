import type { Locale } from '../api';

export const shippingSummary = {
  pl: { details: 'Szczegóły kwoty', total: 'Razem z dostawą {price}' },
  en: { details: 'Price details', total: 'Total with delivery {price}' },
  uk: { details: 'Деталі суми', total: 'Разом із доставкою {price}' },
  ru: { details: 'Детали суммы', total: 'Итого с доставкой {price}' },
  tr: { details: 'Fiyat ayrıntıları', total: 'Teslimat dahil toplam {price}' },
  sq: { details: 'Detajet e çmimit', total: 'Gjithsej me dërgesën {price}' },
} satisfies Record<Locale, { details: string; total: string }>;
