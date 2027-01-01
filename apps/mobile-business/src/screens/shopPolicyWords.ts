import type { Locale } from '../api';

export const shopPolicyWords = {
  ru: {
    off: 'Отключено',
    hold: 'Хранить заказ',
    missed: 'если клиент не пришёл',
    release: 'Если клиент не забрал заказ, товар вернётся в продажу.',
    days: ['день', 'дня', 'дней'],
    warn: 'Предупреждать',
    low: 'когда товар заканчивается',
    unit: 'шт.',
    hint: 'Для товаров без своего порога. Оставьте поле пустым, чтобы отключить.',
    pause: 'Пауза магазина',
    reason: 'Клиенты временно не могут заказать',
    paused: 'Магазин на паузе',
    info: 'Клиенты видят товары, но заказать не могут.',
    done: 'Готово',
  },
  uk: {
    off: 'Вимкнено',
    hold: 'Зберігати замовлення',
    missed: 'якщо клієнт не прийшов',
    release: 'Якщо клієнт не забрав замовлення, товар повернеться у продаж.',
    days: ['день', 'дні', 'днів'],
    warn: 'Попереджати',
    low: 'коли товар закінчується',
    unit: 'шт.',
    hint: 'Для товарів без власного порога. Залиште поле порожнім, щоб вимкнути.',
    pause: 'Пауза магазину',
    reason: 'Клієнти тимчасово не можуть замовити',
    paused: 'Магазин на паузі',
    info: 'Клієнти бачать товари, але не можуть замовити.',
    done: 'Готово',
  },
  pl: {
    off: 'Wyłączone',
    hold: 'Przechowuj zamówienie',
    missed: 'jeśli klient nie przyszedł',
    release: 'Jeśli klient nie odbierze zamówienia, produkt wróci do sprzedaży.',
    days: ['dzień', 'dni', 'dni'],
    warn: 'Powiadom',
    low: 'gdy produkt się kończy',
    unit: 'szt.',
    hint: 'Dla produktów bez własnego progu. Zostaw puste pole, aby wyłączyć.',
    pause: 'Wstrzymaj sklep',
    reason: 'Klienci chwilowo nie mogą zamawiać',
    paused: 'Sklep wstrzymany',
    info: 'Klienci widzą produkty, ale nie mogą ich zamówić.',
    done: 'Gotowe',
  },
  en: {
    off: 'Off',
    hold: 'Hold orders',
    missed: 'if the client doesn’t show up',
    release: 'If a client doesn’t collect an order, the product goes back on sale.',
    days: ['day', 'days', 'days'],
    warn: 'Notify me',
    low: 'when stock runs low',
    unit: 'pcs',
    hint: 'For products without their own threshold. Leave blank to turn off.',
    pause: 'Pause shop',
    reason: 'Clients can’t order for now',
    paused: 'Shop paused',
    info: 'Clients can see products but can’t order them.',
    done: 'Done',
  },
} as const;

export function holdLabel(locale: Locale, n: number) {
  const last = n % 10;
  const form =
    locale === 'en' || locale === 'pl'
      ? n === 1
        ? 0
        : 2
      : n % 100 >= 11 && n % 100 <= 14
        ? 2
        : last === 1
          ? 0
          : last >= 2 && last <= 4
            ? 1
            : 2;
  return n + ' ' + shopPolicyWords[locale].days[form];
}
