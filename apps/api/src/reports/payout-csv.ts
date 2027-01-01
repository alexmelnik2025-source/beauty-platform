/**
 * Task 391: "CSV wypłat" — what each specialist earned in a period, for the salon's accountant:
 * visits, what their paid visits brought, the commission (task 373), the tips (task 229) and
 * the total to pay out. Owner 08.12.2026: also the products sold at their visits and the separate
 * commission on them (0 = none), part of the total. Same file format as the visits CSV (task 30): UTF-8 with a byte order
 * mark, ";" between the columns, a decimal comma (point for en). No client data at all.
 */

import { amount, cell, type CsvLocale } from './visits-csv';

export interface PayoutCsvLine {
  staff: string;
  completed: number;
  paid: number;
  revenueGrosze: number;
  /** null = the salon set no commission for this specialist. */
  commissionPercent: number | null;
  commissionGrosze: number | null;
  productsGrosze: number;
  productCommissionPercent: number;
  productCommissionGrosze: number;
  tipsGrosze: number;
}

type Header = [
  staff: string,
  completed: string,
  paid: string,
  revenue: string,
  percent: string,
  commission: string,
  products: string,
  productPercent: string,
  productCommission: string,
  tips: string,
  payout: string,
];

const HEADERS: Record<CsvLocale, { header: Header; total: string }> = {
  pl: {
    header: [
      'Specjalista',
      'Odbyte wizyty',
      'Opłacone wizyty',
      'Przychód',
      'Prowizja %',
      'Prowizja',
      'Produkty',
      'Prowizja od produktów %',
      'Prowizja od produktów',
      'Napiwki',
      'Do wypłaty',
    ],
    total: 'Razem',
  },
  uk: {
    header: [
      'Спеціаліст',
      'Візитів відбулося',
      'Оплачених візитів',
      'Виторг',
      'Комісія %',
      'Комісія',
      'Товари',
      'Комісія з товарів %',
      'Комісія з товарів',
      'Чайові',
      'До виплати',
    ],
    total: 'Разом',
  },
  ru: {
    header: [
      'Специалист',
      'Состоявшихся визитов',
      'Оплаченных визитов',
      'Выручка',
      'Комиссия %',
      'Комиссия',
      'Товары',
      'Комиссия с товаров %',
      'Комиссия с товаров',
      'Чаевые',
      'К выплате',
    ],
    total: 'Итого',
  },
  en: {
    header: [
      'Specialist',
      'Completed visits',
      'Paid visits',
      'Revenue',
      'Commission %',
      'Commission',
      'Products',
      'Product commission %',
      'Product commission',
      'Tips',
      'To pay out',
    ],
    total: 'Total',
  },
  lt: {
    header: [
      'Specialistas',
      'Įvykę vizitai',
      'Apmokėti vizitai',
      'Pajamos',
      'Komisinis atlygis %',
      'Komisinis atlygis',
      'Produktai',
      'Komisinis atlygis už produktus %',
      'Komisinis atlygis už produktus',
      'Arbatpinigiai',
      'Išmokėtina suma',
    ],
    total: 'Iš viso',
  },
  de: {
    header: [
      'Fachkraft',
      'Abgeschlossene Termine',
      'Bezahlte Termine',
      'Umsatz',
      'Provision %',
      'Provision',
      'Produkte',
      'Produktprovision %',
      'Produktprovision',
      'Trinkgeld',
      'Auszuzahlen',
    ],
    total: 'Gesamt',
  },
  fr: {
    header: [
      'Spécialiste',
      'Rendez-vous terminés',
      'Rendez-vous payés',
      'Chiffre d’affaires',
      'Commission %',
      'Commission',
      'Produits',
      'Commission sur produits %',
      'Commission sur produits',
      'Pourboires',
      'À verser',
    ],
    total: 'Total',
  },
  es: {
    header: [
      'Profesional',
      'Citas realizadas',
      'Citas pagadas',
      'Ingresos',
      'Comisión %',
      'Comisión',
      'Productos',
      'Comisión de productos %',
      'Comisión de productos',
      'Propinas',
      'A cobrar',
    ],
    total: 'Total',
  },
  it: {
    header: [
      'Specialista',
      'Appuntamenti completati',
      'Appuntamenti pagati',
      'Incassi',
      'Provvigione %',
      'Provvigione',
      'Prodotti',
      'Provvigione prodotti %',
      'Provvigione prodotti',
      'Mance',
      'Da pagare',
    ],
    total: 'Totale',
  },
  pt: {
    header: [
      'Profissional',
      'Marcações realizadas',
      'Marcações pagas',
      'Receita',
      'Comissão %',
      'Comissão',
      'Produtos',
      'Comissão de produtos %',
      'Comissão de produtos',
      'Gorjetas',
      'A receber',
    ],
    total: 'Total',
  },
};

/** 45.5 → "45,5" (pl, uk, ru) / "45.5" (en). */
function percent(value: number, locale: CsvLocale): string {
  const text = String(value);
  return locale === 'en' ? text : text.replace('.', ',');
}

export function payoutCsv(lines: PayoutCsvLine[], locale: CsvLocale): string {
  const t = HEADERS[locale];
  const out = [t.header.map(cell).join(';')];
  const sum = {
    completed: 0,
    paid: 0,
    revenue: 0,
    commission: 0,
    products: 0,
    productCommission: 0,
    tips: 0,
  };
  for (const l of lines) {
    const commission = l.commissionGrosze ?? 0;
    sum.completed += l.completed;
    sum.paid += l.paid;
    sum.revenue += l.revenueGrosze;
    sum.commission += commission;
    sum.products += l.productsGrosze;
    sum.productCommission += l.productCommissionGrosze;
    sum.tips += l.tipsGrosze;
    out.push(
      [
        cell(l.staff),
        String(l.completed),
        String(l.paid),
        amount(l.revenueGrosze, locale),
        l.commissionPercent === null ? '' : percent(l.commissionPercent, locale),
        l.commissionGrosze === null ? '' : amount(l.commissionGrosze, locale),
        amount(l.productsGrosze, locale),
        percent(l.productCommissionPercent, locale),
        amount(l.productCommissionGrosze, locale),
        amount(l.tipsGrosze, locale),
        amount(commission + l.productCommissionGrosze + l.tipsGrosze, locale),
      ].join(';'),
    );
  }
  out.push(
    [
      cell(t.total),
      String(sum.completed),
      String(sum.paid),
      amount(sum.revenue, locale),
      '',
      amount(sum.commission, locale),
      amount(sum.products, locale),
      '',
      amount(sum.productCommission, locale),
      amount(sum.tips, locale),
      amount(sum.commission + sum.productCommission + sum.tips, locale),
    ].join(';'),
  );
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
