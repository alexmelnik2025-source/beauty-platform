import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

export const pickupWords = {
  pl: { label: 'Odbiór', hand: 'Wydaj i przyjmij płatność', payment: 'Płatność w salonie' },
  en: { label: 'Pickup', hand: 'Hand over and collect payment', payment: 'Pay at the salon' },
  uk: { label: 'Самовивіз', hand: 'Видати й прийняти оплату', payment: 'Оплата в салоні' },
  ru: { label: 'Самовывоз', hand: 'Выдать и принять оплату', payment: 'Оплата в салоне' },
  tr: { label: 'Teslim alma', hand: 'Teslim et ve ödemeyi al', payment: 'Salonda ödeme' },
  sq: { label: 'Tërheqja', hand: 'Dorëzo dhe merr pagesën', payment: 'Pagesa në sallon' },
  lt: { label: 'Atsiėmimas', hand: 'Atiduoti ir priimti mokėjimą', payment: 'Mokėjimas salone' },
  de: { label: 'Abholung', hand: 'Übergeben und kassieren', payment: 'Zahlung im Salon' },
  fr: { label: 'Retrait', hand: 'Remettre et encaisser', payment: 'Paiement au salon' },
  es: { label: 'Recogida', hand: 'Entregar y cobrar', payment: 'Pago en el salón' },
  it: { label: 'Ritiro', hand: 'Consegna e incassa', payment: 'Pagamento in salone' },
  pt: { label: 'Levantamento', hand: 'Entregar e cobrar', payment: 'Pagamento no salão' },
};

export function pickupLabel(t: Dictionary) {
  return pickupWords[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'].label;
}

export const pickupDesk = {
  pl: {
    ready: 'Gotowe do odbioru',
    code: 'Kod zamówienia',
    missing: 'Nie znaleziono zamówienia. Sprawdź kod.',
  },
  en: {
    ready: 'Ready for pickup',
    code: 'Order code',
    missing: 'Order not found. Check the code.',
  },
  ru: { ready: 'Готово к выдаче', code: 'Код заказа', missing: 'Заказ не найден. Проверьте код.' },
  uk: {
    ready: 'Готово до видачі',
    code: 'Код замовлення',
    missing: 'Замовлення не знайдено. Перевірте код.',
  },
  tr: {
    ready: 'Teslim almaya hazır',
    code: 'Sipariş kodu',
    missing: 'Sipariş bulunamadı. Kodu kontrol edin.',
  },
  sq: {
    ready: 'Gati për tërheqje',
    code: 'Kodi i porosisë',
    missing: 'Porosia nuk u gjet. Kontrollo kodin.',
  },
  lt: {
    ready: 'Paruošta atsiimti',
    code: 'Užsakymo kodas',
    missing: 'Užsakymas nerastas. Patikrinkite kodą.',
  },
  de: {
    ready: 'Abholbereit',
    code: 'Bestellcode',
    missing: 'Bestellung nicht gefunden. Prüfen Sie den Code.',
  },
  fr: {
    ready: 'Prête à retirer',
    code: 'Code de commande',
    missing: 'Commande introuvable. Vérifiez le code.',
  },
  es: {
    ready: 'Listo para recoger',
    code: 'Código del pedido',
    missing: 'Pedido no encontrado. Compruebe el código.',
  },
  it: {
    ready: 'Pronto per il ritiro',
    code: 'Codice ordine',
    missing: 'Ordine non trovato. Controlli il codice.',
  },
  pt: {
    ready: 'Pronta a levantar',
    code: 'Código da encomenda',
    missing: 'Encomenda não encontrada. Verifique o código.',
  },
};
