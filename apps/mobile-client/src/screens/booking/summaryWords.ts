import type { Locale } from '../../api';

/** The short summary: what can be added is a row each. */
export const summaryWords: Record<
  Locale,
  { wishes: string; products: string; code: string; cancelUntil: string }
> = {
  pl: {
    wishes: 'Życzenia i zdjęcia',
    products: 'Produkty do odbioru',
    code: 'Kod lub bonusy',
    cancelUntil: 'Bezpłatnie odwołasz do: {time}.',
  },
  en: {
    wishes: 'Wishes and photos',
    products: 'Products to pick up',
    code: 'Code or bonuses',
    cancelUntil: 'Free cancellation until: {time}.',
  },
  uk: {
    wishes: 'Побажання і фото',
    products: 'Товари до візиту',
    code: 'Код або бонуси',
    cancelUntil: 'Безкоштовно скасуєте до: {time}.',
  },
  ru: {
    wishes: 'Пожелания и фото',
    products: 'Товары к визиту',
    code: 'Код или бонусы',
    cancelUntil: 'Бесплатно отменить можно до: {time}.',
  },
  tr: {
    wishes: 'İstekler ve fotoğraflar',
    products: 'Teslim alınacak ürünler',
    code: 'Kod veya bonuslar',
    cancelUntil: 'Ücretsiz iptal için son zaman: {time}.',
  },
  sq: {
    wishes: 'Dëshirat dhe fotot',
    products: 'Produkte për t’u marrë',
    code: 'Kodi ose bonuset',
    cancelUntil: 'Anulim pa pagesë deri më: {time}.',
  },
  lt: {
    wishes: 'Pageidavimai ir nuotraukos',
    products: 'Prekės atsiimti',
    code: 'Kodas arba bonusai',
    cancelUntil: 'Nemokamai atšauksite iki: {time}.',
  },
  de: {
    wishes: 'Wünsche und Fotos',
    products: 'Produkte zum Abholen',
    code: 'Code oder Bonus',
    cancelUntil: 'Kostenlos stornierbar bis: {time}.',
  },
  fr: {
    wishes: 'Souhaits et photos',
    products: 'Produits à retirer',
    code: 'Code ou bonus',
    cancelUntil: 'Annulation gratuite jusqu’au : {time}.',
  },
  es: {
    wishes: 'Deseos y fotos',
    products: 'Productos para recoger',
    code: 'Código o bonus',
    cancelUntil: 'Cancelación gratuita hasta: {time}.',
  },
  it: {
    wishes: 'Desideri e foto',
    products: 'Prodotti da ritirare',
    code: 'Codice o bonus',
    cancelUntil: 'Cancellazione gratuita fino a: {time}.',
  },
  pt: {
    wishes: 'Pedidos e fotografias',
    products: 'Produtos a levantar',
    code: 'Código ou bónus',
    cancelUntil: 'Cancelamento gratuito até: {time}.',
  },
  lv: {
    wishes: 'Vēlmes un fotogrāfijas',
    products: 'Preces saņemšanai',
    code: 'Kods vai bonusi',
    cancelUntil: 'Bez maksas atcelsiet līdz: {time}.',
  },
  et: {
    wishes: 'Soovid ja fotod',
    products: 'Kaasa võetavad tooted',
    code: 'Kood või boonused',
    cancelUntil: 'Tasuta tühistamine kuni: {time}.',
  },
  cs: {
    wishes: 'Přání a fotky',
    products: 'Produkty k vyzvednutí',
    code: 'Kód nebo bonusy',
    cancelUntil: 'Zdarma zrušíte do: {time}.',
  },
  sk: {
    wishes: 'Želania a fotky',
    products: 'Produkty na vyzdvihnutie',
    code: 'Kód alebo bonusy',
    cancelUntil: 'Bezplatne zrušíte do: {time}.',
  },
  nl: {
    wishes: 'Wensen en foto’s',
    products: 'Producten om op te halen',
    code: 'Code of bonus',
    cancelUntil: 'Gratis annuleren tot: {time}.',
  },
  ro: {
    wishes: 'Dorințe și fotografii',
    products: 'Produse de ridicat',
    code: 'Cod sau bonusuri',
    cancelUntil: 'Anulare gratuită până la: {time}.',
  },
  bg: {
    wishes: 'Пожелания и снимки',
    products: 'Продукти за вземане',
    code: 'Код или бонуси',
    cancelUntil: 'Безплатна отмяна до: {time}.',
  },
  hr: {
    wishes: 'Želje i fotografije',
    products: 'Proizvodi za preuzimanje',
    code: 'Kod ili bonusi',
    cancelUntil: 'Besplatno otkazivanje do: {time}.',
  },
  sl: {
    wishes: 'Želje in fotografije',
    products: 'Izdelki za prevzem',
    code: 'Koda ali bonusi',
    cancelUntil: 'Brezplačna odpoved do: {time}.',
  },
  da: {
    wishes: 'Ønsker og billeder',
    products: 'Produkter til afhentning',
    code: 'Kode eller bonus',
    cancelUntil: 'Gratis afbestilling indtil: {time}.',
  },
  sv: {
    wishes: 'Önskemål och bilder',
    products: 'Produkter att hämta',
    code: 'Kod eller bonus',
    cancelUntil: 'Kostnadsfri avbokning till: {time}.',
  },
  fi: {
    wishes: 'Toiveet ja kuvat',
    products: 'Noudettavat tuotteet',
    code: 'Koodi tai bonukset',
    cancelUntil: 'Maksuton peruutus viimeistään: {time}.',
  },
  el: {
    wishes: 'Επιθυμίες και φωτογραφίες',
    products: 'Προϊόντα για παραλαβή',
    code: 'Κωδικός ή μπόνους',
    cancelUntil: 'Δωρεάν ακύρωση έως: {time}.',
  },
  hu: {
    wishes: 'Kívánságok és fotók',
    products: 'Átvehető termékek',
    code: 'Kód vagy bónusz',
    cancelUntil: 'Ingyenes lemondás eddig: {time}.',
  },
};
