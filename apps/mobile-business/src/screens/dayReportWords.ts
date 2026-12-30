import type { Locale } from '../api';
import type { ReportPerson } from '../dayReport';
import { pluralForm } from '../plural';
import { percentOf } from './dayNetWords';

/** Words of the day report. The three forms: 1, 2–4, 5 and more. */
export const dayReportWords = {
  ru: {
    services: 'Услуги',
    products: 'Товары',
    keeps: 'Остаётся салону',
    team: 'Мастера',
    toSalon: 'Салону',
    nobody: 'Без мастера',
    sale: 'Продажа',
    inSalon: '{n} в салоне',
    saleNote: 'Товары, которые продал мастер, стоят у самого мастера.',
    sold: 'Что продали',
    clients: 'Клиенты',
    street: 'Покупатель с улицы',
    pickup: 'Забрал заказ из приложения',
    courier: 'Заказ доставлен курьером',
    unpaid: 'Не оплачено',
    at: 'в {time}',
    fromServices: 'С услуг',
    fromProducts: 'С товаров',
    tips: 'Чаевые',
    clientForms: ['клиент', 'клиента', 'клиентов'],
    serviceForms: ['услуга', 'услуги', 'услуг'],
    productForms: ['товар', 'товара', 'товаров'],
  },
  uk: {
    services: 'Послуги',
    products: 'Товари',
    keeps: 'Залишається салону',
    team: 'Майстри',
    toSalon: 'Салону',
    nobody: 'Без майстра',
    sale: 'Продаж',
    inSalon: '{n} у салоні',
    saleNote: 'Товари, які продав майстер, стоять у самого майстра.',
    sold: 'Що продали',
    clients: 'Клієнти',
    street: 'Покупець з вулиці',
    pickup: 'Забрав замовлення із застосунку',
    courier: 'Замовлення доставив кур’єр',
    unpaid: 'Не оплачено',
    at: 'о {time}',
    fromServices: 'З послуг',
    fromProducts: 'З товарів',
    tips: 'Чайові',
    clientForms: ['клієнт', 'клієнти', 'клієнтів'],
    serviceForms: ['послуга', 'послуги', 'послуг'],
    productForms: ['товар', 'товари', 'товарів'],
  },
  pl: {
    services: 'Usługi',
    products: 'Produkty',
    keeps: 'Zostaje w salonie',
    team: 'Specjaliści',
    toSalon: 'Dla salonu',
    nobody: 'Bez specjalisty',
    sale: 'Sprzedaż',
    inSalon: '{n} w salonie',
    saleNote: 'Produkty sprzedane przez specjalistę są przy jego nazwisku.',
    sold: 'Co sprzedano',
    clients: 'Klienci',
    street: 'Klient z ulicy',
    pickup: 'Odebrane zamówienie z aplikacji',
    courier: 'Zamówienie dostarczone przez kuriera',
    unpaid: 'Nieopłacone',
    at: 'o {time}',
    fromServices: 'Z usług',
    fromProducts: 'Z produktów',
    tips: 'Napiwki',
    clientForms: ['klient', 'klientów', 'klientów'],
    serviceForms: ['usługa', 'usługi', 'usług'],
    productForms: ['produkt', 'produkty', 'produktów'],
  },
  en: {
    services: 'Services',
    products: 'Products',
    keeps: 'Salon keeps',
    team: 'Specialists',
    toSalon: 'To salon',
    nobody: 'No specialist',
    sale: 'Sale',
    inSalon: '{n} in the salon',
    saleNote: 'Products sold by a specialist are listed with that specialist.',
    sold: 'What was sold',
    clients: 'Clients',
    street: 'Walk-in customer',
    pickup: 'Picked up an app order',
    courier: 'Order delivered by courier',
    unpaid: 'Not paid',
    at: 'at {time}',
    fromServices: 'From services',
    fromProducts: 'From products',
    tips: 'Tips',
    clientForms: ['client', 'clients', 'clients'],
    serviceForms: ['service', 'services', 'services'],
    productForms: ['product', 'products', 'products'],
  },
};

type Counted = 'clientForms' | 'serviceForms' | 'productForms';
/** The word that goes with the number: "31 клиент", "40 услуг". */
export function countWord(n: number, of: Counted, locale: Locale) {
  const form = pluralForm(locale, n);
  return dayReportWords[locale][of][form === 'one' ? 0 : form === 'few' ? 1 : 2]!;
}
export const counted = (n: number, of: Counted, locale: Locale) =>
  n + '\u00a0' + countWord(n, of, locale);

/** "9 клиентов · 13 услуг"; an older server does not tell the clients. */
export const servedText = (day: { clients: number | null; services: number }, locale: Locale) =>
  [
    day.clients != null && counted(day.clients, 'clientForms', locale),
    counted(day.services, 'serviceForms', locale),
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * What the amount of a specialist is made of. The percent goes beside the amount only when it
 * alone explains it; otherwise each part has its own, and steps have none.
 */
export function payParts(person: ReportPerson, topUpLabel: string, locale: Locale) {
  const w = dayReportWords[locale];
  const service = percentOf(person.servicePercent ?? null, person.serviceBase, locale);
  const product = percentOf(person.productPercent ?? null, person.productBase, locale);
  const parts = [
    { label: w.fromServices, percent: service, amount: person.serviceCommissionGrosze },
    { label: w.fromProducts, percent: product, amount: person.productCommissionGrosze },
    { label: topUpLabel, percent: null, amount: person.monthTopUpGrosze },
  ].filter((part) => part.amount !== 0);
  const first = parts[0]?.percent ?? null;
  const single = parts.length > 0 && parts.every((part) => part.percent === first);
  return {
    percent: single ? first : null,
    parts: parts.length > 1 && !(single && first) ? parts : [],
  };
}
export const withPercent = (label: string, percent: string | null) =>
  percent ? label + ', ' + percent : label;
