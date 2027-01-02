import { speakAmerican } from './americanWords';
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
  lv: { label: 'Saņemšana', hand: 'Izsniegt un saņemt samaksu', payment: 'Apmaksa salonā' },
  et: { label: 'Kättesaamine', hand: 'Väljasta ja võta makse vastu', payment: 'Tasumine salongis' },
  cs: { label: 'Vyzvednutí', hand: 'Vydat a přijmout platbu', payment: 'Platba v salonu' },
  sk: { label: 'Vyzdvihnutie', hand: 'Vydať a prijať platbu', payment: 'Platba v salóne' },
  nl: { label: 'Afhalen', hand: 'Afgeven en afrekenen', payment: 'Betalen in de salon' },
  ro: { label: 'Ridicare', hand: 'Predă și încasează', payment: 'Plata la salon' },
  bg: { label: 'Вземане', hand: 'Предаване и плащане', payment: 'Плащане в салона' },
  hr: { label: 'Preuzimanje', hand: 'Predaj i naplati', payment: 'Plaćanje u salonu' },
  sl: { label: 'Prevzem', hand: 'Predaj in sprejmi plačilo', payment: 'Plačilo v salonu' },
  da: { label: 'Afhentning', hand: 'Udlever og tag imod betaling', payment: 'Betaling i salonen' },
  sv: { label: 'Hämtning', hand: 'Lämna ut och ta betalt', payment: 'Betalas i salongen' },
  fi: { label: 'Nouto', hand: 'Luovuta ja ota maksu', payment: 'Maksu salongissa' },
  el: { label: 'Παραλαβή', hand: 'Παράδοση και είσπραξη', payment: 'Πληρωμή στο σαλόνι' },
  hu: { label: 'Átvétel', hand: 'Átadás és fizetés', payment: 'Fizetés a szalonban' },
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
  lv: {
    ready: 'Gatavs saņemšanai',
    code: 'Pasūtījuma kods',
    missing: 'Pasūtījums nav atrasts. Pārbaudiet kodu.',
  },
  et: {
    ready: 'Kättesaamiseks valmis',
    code: 'Tellimuse kood',
    missing: 'Tellimust ei leitud. Kontrollige koodi.',
  },
  cs: {
    ready: 'Připraveno k vyzvednutí',
    code: 'Kód objednávky',
    missing: 'Objednávku jsme nenašli. Zkontrolujte kód.',
  },
  sk: {
    ready: 'Pripravené na vyzdvihnutie',
    code: 'Kód objednávky',
    missing: 'Objednávka sa nenašla. Skontrolujte kód.',
  },
  nl: {
    ready: 'Klaar om af te halen',
    code: 'Bestelcode',
    missing: 'Bestelling niet gevonden. Controleer de code.',
  },
  ro: {
    ready: 'Gata de ridicare',
    code: 'Codul comenzii',
    missing: 'Comanda nu a fost găsită. Verificați codul.',
  },
  bg: {
    ready: 'Готова за вземане',
    code: 'Код на поръчката',
    missing: 'Поръчката не е намерена. Проверете кода.',
  },
  hr: {
    ready: 'Spremno za preuzimanje',
    code: 'Kod narudžbe',
    missing: 'Narudžba nije pronađena. Provjerite kod.',
  },
  sl: {
    ready: 'Pripravljeno za prevzem',
    code: 'Koda naročila',
    missing: 'Naročila ni mogoče najti. Preverite kodo.',
  },
  da: {
    ready: 'Klar til afhentning',
    code: 'Ordrekode',
    missing: 'Ordren blev ikke fundet. Tjek koden.',
  },
  sv: {
    ready: 'Redo att hämtas',
    code: 'Beställningskod',
    missing: 'Beställningen hittades inte. Kontrollera koden.',
  },
  fi: {
    ready: 'Noudettavissa',
    code: 'Tilauskoodi',
    missing: 'Tilausta ei löytynyt. Tarkista koodi.',
  },
  el: {
    ready: 'Έτοιμη για παραλαβή',
    code: 'Κωδικός παραγγελίας',
    missing: 'Η παραγγελία δεν βρέθηκε. Ελέγξτε τον κωδικό.',
  },
  hu: {
    ready: 'Átvehető',
    code: 'Rendelési kód',
    missing: 'A rendelés nem található. Ellenőrizze a kódot.',
  },
};

speakAmerican(pickupDesk, {
  es: {
    missing: 'Pedido no encontrado. Verifique el código.',
  },
});
