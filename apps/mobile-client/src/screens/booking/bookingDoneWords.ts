import type { Locale } from '../../api';

export const bookingDoneWords = {
  pl: {
    share: 'Udostępnij',
    reserved: 'Odłożyliśmy dla Ciebie',
    change: 'Zmień produkty',
  },
  en: {
    share: 'Share',
    reserved: 'Set aside for you',
    change: 'Change products',
  },
  uk: {
    share: 'Поділитися',
    reserved: 'Відклали для вас',
    change: 'Змінити товари',
  },
  ru: {
    share: 'Поделиться',
    reserved: 'Отложили для вас',
    change: 'Изменить товары',
  },
  tr: {
    share: 'Paylaş',
    reserved: 'Sizin için ayırdık',
    change: 'Ürünleri değiştir',
  },
  sq: {
    share: 'Ndaj',
    reserved: 'Lamë mënjanë për ju',
    change: 'Ndrysho produktet',
  },
  lt: {
    share: 'Dalytis',
    reserved: 'Atidėjome Jums',
    change: 'Keisti prekes',
  },
  de: {
    share: 'Teilen',
    reserved: 'Für Sie zurückgelegt',
    change: 'Produkte ändern',
  },
  fr: {
    share: 'Partager',
    reserved: 'Mis de côté pour vous',
    change: 'Modifier les produits',
  },
  es: {
    share: 'Compartir',
    reserved: 'Apartado para usted',
    change: 'Cambiar productos',
  },
  it: {
    share: 'Condividi',
    reserved: 'Messo da parte per Lei',
    change: 'Modifica prodotti',
  },
  pt: {
    share: 'Partilhar',
    reserved: 'Reservado para si',
    change: 'Alterar produtos',
  },
  lv: {
    share: 'Kopīgot',
    reserved: 'Atlikām Jums',
    change: 'Mainīt preces',
  },
  et: {
    share: 'Jaga',
    reserved: 'Teile kõrvale pandud',
    change: 'Muuda tooteid',
  },
  cs: {
    share: 'Sdílet',
    reserved: 'Odložili jsme pro vás',
    change: 'Změnit produkty',
  },
  sk: {
    share: 'Zdieľať',
    reserved: 'Odložili sme pre vás',
    change: 'Zmeniť produkty',
  },
  nl: {
    share: 'Delen',
    reserved: 'Voor je apart gelegd',
    change: 'Producten wijzigen',
  },
  ro: {
    share: 'Distribuie',
    reserved: 'Am pus deoparte pentru dvs.',
    change: 'Schimbă produsele',
  },
  bg: {
    share: 'Споделяне',
    reserved: 'Отделихме за Вас',
    change: 'Промяна на продуктите',
  },
  hr: {
    share: 'Podijeli',
    reserved: 'Odvojili smo za vas',
    change: 'Promijeni proizvode',
  },
  sl: {
    share: 'Deli',
    reserved: 'Odloženo za vas',
    change: 'Spremeni izdelke',
  },
  da: {
    share: 'Del',
    reserved: 'Lagt til side til dig',
    change: 'Skift varer',
  },
  sv: {
    share: 'Dela',
    reserved: 'Undanlagt åt dig',
    change: 'Ändra produkter',
  },
  fi: {
    share: 'Jaa',
    reserved: 'Varasimme sinulle',
    change: 'Muuta tuotteita',
  },
  el: {
    share: 'Κοινοποίηση',
    reserved: 'Κρατήσαμε για εσάς',
    change: 'Αλλαγή προϊόντων',
  },
  hu: {
    share: 'Megosztás',
    reserved: 'Félretettük Önnek',
    change: 'Termékek módosítása',
  },
} satisfies Record<Locale, Record<'share' | 'reserved' | 'change', string>>;
