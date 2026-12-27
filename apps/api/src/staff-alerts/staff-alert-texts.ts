import type { Locale } from '../generated/prisma/client';

/**
 * Automation (owner 08.12.2026): the words of the salon's own alerts — the push title and the
 * short lines under it, in the language of the person's account. They show on a lock screen,
 * so they carry less than the feed (🔔): a client's first name only, no phone, no email.
 */
export interface AlertWords {
  morningTitle: string;
  morningMineTitle: string;
  visits: string;
  newClients: string;
  prepare: string;
  unclosedTitle: string;
  syncFailedTitle: string;
  syncFailedBody: string;
  lowStockTitle: string;
  lowStockBody: string;
  approvalTitle: string;
  approvalBody: string;
  /** E-mail to the owner when Base fails (AU-C6). */
  syncMailSubject: string;
  syncMailText: string;
  syncMailTimes?: Record<'one' | 'few' | 'many', string>;
}

export const ALERT_WORDS: Record<Locale, AlertWords> = {
  pl: {
    morningTitle: 'Plan dnia',
    morningMineTitle: 'Twój dzień',
    visits: 'Wizyty',
    newClients: 'Nowi klienci',
    prepare: 'Przygotuj',
    unclosedTitle: 'Niezamknięte wizyty: {count}',
    syncFailedTitle: 'Base: synchronizacja nie działa',
    syncFailedBody: 'Nieudane próby z rzędu: {failures} · {code}',
    lowStockTitle: 'Kończy się: {name}',
    lowStockBody: 'Zostało: {stock} szt. (próg {threshold})',
    approvalTitle: 'Rezerwacja czeka na akceptację',
    approvalBody: 'Czeka {hours} godz.',
    syncMailSubject: 'Base: synchronizacja produktów nie działa — {salon}',
    syncMailText:
      'Dzień dobry,\n\nsynchronizacja cen i stanów z Base nie udała się {failures} razy z rzędu (ostatni błąd: {code}). Ceny i stany w aplikacji mogą być nieaktualne.\n\nSprawdź połączenie: {link}\n\nTo powiadomienie przychodzi raz na każdą serię błędów. Można je wyłączyć w aplikacji: Powiadomienia → Ustawienia powiadomień.',
  },
  en: {
    morningTitle: 'Plan of the day',
    morningMineTitle: 'Your day',
    visits: 'Visits',
    newClients: 'New clients',
    prepare: 'Prepare',
    unclosedTitle: 'Visits not closed: {count}',
    syncFailedTitle: 'Base: sync is not working',
    syncFailedBody: '{failures} failed attempts in a row · {code}',
    lowStockTitle: 'Running low: {name}',
    lowStockBody: 'Left: {stock} pcs (level {threshold})',
    approvalTitle: 'A booking is waiting for approval',
    approvalBody: 'Waiting {hours} h',
    syncMailSubject: 'Base: product sync is not working — {salon}',
    syncMailText:
      'Hello,\n\nrenewing prices and stock from Base failed {failures} times in a row (last error: {code}). Prices and stock in the app may be out of date.\n\nCheck the connection: {link}\n\nYou get this once per run of failures. You can turn it off in the app: Notifications → Notification settings.',
  },
  uk: {
    morningTitle: 'План дня',
    morningMineTitle: 'Ваш день',
    visits: 'Візити',
    newClients: 'Нові клієнти',
    prepare: 'Підготувати',
    unclosedTitle: 'Незакриті візити: {count}',
    syncFailedTitle: 'Base: синхронізація не працює',
    syncFailedBody: 'Невдалі спроби поспіль: {failures} · {code}',
    lowStockTitle: 'Закінчується: {name}',
    lowStockBody: 'Залишилось: {stock} шт. (поріг {threshold})',
    approvalTitle: 'Запис чекає на підтвердження',
    approvalBody: 'Чекає {hours} год.',
    syncMailSubject: 'Base: синхронізація товарів не працює — {salon}',
    syncMailTimes: { one: 'раз', few: 'рази', many: 'разів' },
    syncMailText:
      'Добрий день,\n\nоновлення цін і залишків з Base не вдалося {failures} {times} поспіль (остання помилка: {code}). Ціни й залишки в застосунку можуть бути неактуальні.\n\nПеревірте підключення: {link}\n\nЦей лист приходить один раз на кожну серію помилок. Вимкнути можна в застосунку: Сповіщення → Налаштування сповіщень.',
  },
  ru: {
    morningTitle: 'План дня',
    morningMineTitle: 'Ваш день',
    visits: 'Визиты',
    newClients: 'Новые клиенты',
    prepare: 'Подготовить',
    unclosedTitle: 'Незакрытые визиты: {count}',
    syncFailedTitle: 'Base: синхронизация не работает',
    syncFailedBody: 'Неудачные попытки подряд: {failures} · {code}',
    lowStockTitle: 'Заканчивается: {name}',
    lowStockBody: 'Осталось: {stock} шт. (порог {threshold})',
    approvalTitle: 'Запись ждёт подтверждения',
    approvalBody: 'Ждёт {hours} ч.',
    syncMailSubject: 'Base: синхронизация товаров не работает — {salon}',
    syncMailTimes: { one: 'раз', few: 'раза', many: 'раз' },
    syncMailText:
      'Добрый день,\n\nобновление цен и остатков из Base не удалось {failures} {times} подряд (последняя ошибка: {code}). Цены и остатки в приложении могут быть неактуальны.\n\nПроверьте подключение: {link}\n\nЭто письмо приходит один раз на каждую серию ошибок. Отключить можно в приложении: Уведомления → Настройки уведомлений.',
  },
  tr: {
    morningTitle: 'Günün planı',
    morningMineTitle: 'Gününüz',
    visits: 'Randevular',
    newClients: 'Yeni müşteriler',
    prepare: 'Hazırla',
    unclosedTitle: 'Kapatılmamış randevular: {count}',
    syncFailedTitle: 'Base: senkronizasyon çalışmıyor',
    syncFailedBody: 'Art arda {failures} başarısız deneme · {code}',
    lowStockTitle: 'Azalıyor: {name}',
    lowStockBody: 'Kalan: {stock} adet (eşik {threshold})',
    approvalTitle: 'Bir rezervasyon onay bekliyor',
    approvalBody: '{hours} saattir bekliyor',
    syncMailSubject: 'Base: ürün senkronizasyonu çalışmıyor — {salon}',
    syncMailText:
      'Merhaba,\n\nBase’den fiyat ve stok yenileme art arda {failures} kez başarısız oldu (son hata: {code}). Uygulamadaki fiyatlar ve stoklar güncel olmayabilir.\n\nBağlantıyı kontrol edin: {link}\n\nBu e-posta her hata serisi için bir kez gelir. Uygulamada kapatabilirsiniz: Bildirimler → Bildirim ayarları.',
  },
  sq: {
    morningTitle: 'Plani i ditës',
    morningMineTitle: 'Dita juaj',
    visits: 'Vizita',
    newClients: 'Klientë të rinj',
    prepare: 'Përgatit',
    unclosedTitle: 'Vizita të pambyllura: {count}',
    syncFailedTitle: 'Base: sinkronizimi nuk funksionon',
    syncFailedBody: '{failures} përpjekje të dështuara radhazi · {code}',
    lowStockTitle: 'Po mbaron: {name}',
    lowStockBody: 'Kanë mbetur: {stock} copë (pragu {threshold})',
    approvalTitle: 'Një rezervim pret miratim',
    approvalBody: 'Pret {hours} orë',
    syncMailSubject: 'Base: sinkronizimi i produkteve nuk funksionon — {salon}',
    syncMailText:
      'Përshëndetje,\n\nrifreskimi i çmimeve dhe stoqeve nga Base dështoi {failures} herë radhazi (gabimi i fundit: {code}). Çmimet dhe stoqet në aplikacion mund të mos jenë të sakta.\n\nKontrolloni lidhjen: {link}\n\nKy email vjen një herë për çdo seri gabimesh. Mund ta çaktivizoni në aplikacion: Njoftimet → Cilësimet e njoftimeve.',
  },
};

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) =>
    key in values ? String(values[key]) : all,
  );
}

/** AU-C4 / AU-C10: the monthly summary and the specialist's statement (push and e-mail). */
export interface MonthlyWords {
  summaryTitle: string;
  statementTitle: string;
  summarySubject: string;
  summaryLead: string;
  revenue: string;
  ownerEarnings: string;
  visits: string;
  noShows: string;
  payouts: string;
  topServices: string;
  open: string;
  statementSubject: string;
  statementLead: string;
  services: string;
  products: string;
  tips: string;
  payout: string;
  footer: string;
}

export const MONTHLY_WORDS: Record<Locale, MonthlyWords> = {
  pl: {
    summaryTitle: 'Podsumowanie miesiąca {month}',
    statementTitle: 'Twoje rozliczenie za {month}',
    summarySubject: 'Podsumowanie miesiąca {month} — {salon}',
    summaryLead: 'Dzień dobry,\n\noto podsumowanie miesiąca {month} w salonie {salon}:',
    revenue: 'Przychód',
    ownerEarnings: 'Zarobek właściciela',
    visits: 'Wizyty',
    noShows: 'Nie przyszli',
    payouts: 'Wypłaty dla zespołu',
    topServices: 'Najpopularniejsze usługi',
    open: 'Szczegóły w raportach',
    statementSubject: 'Twoje rozliczenie za {month} — {salon}',
    statementLead: 'Dzień dobry {name},\n\noto Twoje rozliczenie za {month} w salonie {salon}:',
    services: 'Usługi',
    products: 'Produkty',
    tips: 'Napiwki',
    payout: 'Do wypłaty',
    footer: 'To powiadomienie można wyłączyć w aplikacji: Powiadomienia → Ustawienia powiadomień.',
  },
  en: {
    summaryTitle: 'Summary of {month}',
    statementTitle: 'Your statement for {month}',
    summarySubject: 'Summary of {month} — {salon}',
    summaryLead: 'Hello,\n\nhere is the summary of {month} at {salon}:',
    revenue: 'Revenue',
    ownerEarnings: 'Owner earnings',
    visits: 'Visits',
    noShows: 'No-shows',
    payouts: 'Team payouts',
    topServices: 'Top services',
    open: 'Details in reports',
    statementSubject: 'Your statement for {month} — {salon}',
    statementLead: 'Hello {name},\n\nhere is your statement for {month} at {salon}:',
    services: 'Services',
    products: 'Products',
    tips: 'Tips',
    payout: 'To be paid',
    footer: 'You can turn this off in the app: Notifications → Notification settings.',
  },
  uk: {
    summaryTitle: 'Підсумки місяця {month}',
    statementTitle: 'Ваш розрахунок за {month}',
    summarySubject: 'Підсумки місяця {month} — {salon}',
    summaryLead: 'Добрий день,\n\nось підсумки місяця {month} у салоні {salon}:',
    revenue: 'Виручка',
    ownerEarnings: 'Заробіток власника',
    visits: 'Візити',
    noShows: 'Не прийшли',
    payouts: 'Виплати команді',
    topServices: 'Найпопулярніші послуги',
    open: 'Деталі у звітах',
    statementSubject: 'Ваш розрахунок за {month} — {salon}',
    statementLead: 'Добрий день, {name},\n\nось ваш розрахунок за {month} у салоні {salon}:',
    services: 'Послуги',
    products: 'Товари',
    tips: 'Чайові',
    payout: 'До виплати',
    footer: 'Вимкнути можна в застосунку: Сповіщення → Налаштування сповіщень.',
  },
  ru: {
    summaryTitle: 'Итоги месяца {month}',
    statementTitle: 'Ваш расчёт за {month}',
    summarySubject: 'Итоги месяца {month} — {salon}',
    summaryLead: 'Добрый день,\n\nвот итоги месяца {month} в салоне {salon}:',
    revenue: 'Выручка',
    ownerEarnings: 'Заработок владельца',
    visits: 'Визиты',
    noShows: 'Не пришли',
    payouts: 'Выплаты команде',
    topServices: 'Популярные услуги',
    open: 'Подробнее в отчётах',
    statementSubject: 'Ваш расчёт за {month} — {salon}',
    statementLead: 'Добрый день, {name},\n\nвот ваш расчёт за {month} в салоне {salon}:',
    services: 'Услуги',
    products: 'Товары',
    tips: 'Чаевые',
    payout: 'К выплате',
    footer: 'Отключить можно в приложении: Уведомления → Настройки уведомлений.',
  },
  tr: {
    summaryTitle: '{month} özeti',
    statementTitle: '{month} hesap özetiniz',
    summarySubject: '{month} özeti — {salon}',
    summaryLead: 'Merhaba,\n\n{salon} için {month} özeti:',
    revenue: 'Gelir',
    ownerEarnings: 'Sahibin kazancı',
    visits: 'Randevular',
    noShows: 'Gelmeyenler',
    payouts: 'Ekip ödemeleri',
    topServices: 'En popüler hizmetler',
    open: 'Ayrıntılar raporlarda',
    statementSubject: '{month} hesap özetiniz — {salon}',
    statementLead: 'Merhaba {name},\n\n{salon} için {month} hesap özetiniz:',
    services: 'Hizmetler',
    products: 'Ürünler',
    tips: 'Bahşişler',
    payout: 'Ödenecek',
    footer: 'Uygulamada kapatabilirsiniz: Bildirimler → Bildirim ayarları.',
  },
  sq: {
    summaryTitle: 'Përmbledhja e {month}',
    statementTitle: 'Llogaria juaj për {month}',
    summarySubject: 'Përmbledhja e {month} — {salon}',
    summaryLead: 'Përshëndetje,\n\nja përmbledhja e {month} në {salon}:',
    revenue: 'Të ardhurat',
    ownerEarnings: 'Fitimi i pronarit',
    visits: 'Vizita',
    noShows: 'Nuk erdhën',
    payouts: 'Pagesat e ekipit',
    topServices: 'Shërbimet më të kërkuara',
    open: 'Detajet në raporte',
    statementSubject: 'Llogaria juaj për {month} — {salon}',
    statementLead: 'Përshëndetje {name},\n\nja llogaria juaj për {month} në {salon}:',
    services: 'Shërbimet',
    products: 'Produktet',
    tips: 'Bakshishet',
    payout: 'Për pagesë',
    footer: 'Mund ta çaktivizoni në aplikacion: Njoftimet → Cilësimet e njoftimeve.',
  },
};

export const SETTLEMENT_WORDS: Record<
  Locale,
  Record<'end' | 'review' | 'remind' | 'missing' | 'manager' | 'cover', string>
> = {
  pl: {
    end: 'Zmiana zakończona',
    review: 'Rozlicz dzień {date} — gotówka, karta i napiwki.',
    remind: 'Rozlicz dzień, {name}',
    missing: '{date} · Wizyty bez oznaczonej płatności: {n}. Dotknij, aby rozliczyć.',
    manager: '{name} nie rozliczył dnia',
    cover: 'Nie można zamknąć kasy za {date}. Rozliczyć za niego?',
  },
  en: {
    end: 'Your shift has ended',
    review: 'Settle {date} — cash, card and tips.',
    remind: 'Settle your day, {name}',
    missing: '{date} · Visits without a payment method: {n}. Tap to settle.',
    manager: '{name} hasn’t settled the day',
    cover: 'The till for {date} can’t be closed. Settle for them?',
  },
  uk: {
    end: 'Зміна закінчилася',
    review: 'Розрахуй день {date} — готівка, картка й чайові.',
    remind: 'Розрахуй день, {name}',
    missing: '{date} · Візитів без позначки про оплату: {n}. Натисни, щоб розрахувати.',
    manager: '{name} не розрахував день',
    cover: 'Касу за {date} неможливо закрити. Розрахувати за нього?',
  },
  ru: {
    end: 'Смена закончилась',
    review: 'Рассчитай день {date} — наличные, карта и чаевые.',
    remind: 'Закрой день, {name}',
    missing: '{date} · Визитов без отметки оплаты: {n}. Нажми, чтобы рассчитать.',
    manager: '{name} не рассчитал день',
    cover: 'Кассу за {date} нельзя закрыть. Рассчитать за него?',
  },
  tr: {
    end: 'Vardiyan bitti',
    review: '{date} gününün hesabını kapat — nakit, kart ve bahşişler.',
    remind: 'Günü kapat, {name}',
    missing:
      '{date} · Ödeme yöntemi işaretlenmemiş randevu sayısı: {n}. Hesabı kapatmak için dokun.',
    manager: '{name} günün hesabını kapatmadı',
    cover: '{date} kasası kapatılamıyor. Onun yerine hesabı kapatmak ister misin?',
  },
  sq: {
    end: 'Turni mbaroi',
    review: 'Mbyll llogaritë e datës {date} — para në dorë, kartë dhe bakshishe.',
    remind: 'Mbyll llogaritë e ditës, {name}',
    missing: '{date} · Vizita pa mënyrë pagese: {n}. Prek për të mbyllur llogaritë.',
    manager: '{name} nuk i ka mbyllur llogaritë e ditës',
    cover: 'Arka e datës {date} nuk mund të mbyllet. T’i mbyllësh llogaritë në vend të tij?',
  },
};

/** A shop order of the salon. No client name: the number and the pickup time are enough. */
export const ORDER_WORDS: Record<
  Locale,
  Record<'new' | 'cancelled' | 'pickup' | 'shipping', string>
> = {
  pl: {
    new: 'Nowe zamówienie',
    cancelled: 'Klient anulował zamówienie',
    pickup: 'Odbiór',
    shipping: 'Wysyłka',
  },
  en: {
    new: 'New order',
    cancelled: 'The client cancelled an order',
    pickup: 'Pickup',
    shipping: 'Shipping',
  },
  uk: {
    new: 'Нове замовлення',
    cancelled: 'Клієнт скасував замовлення',
    pickup: 'Самовивіз',
    shipping: 'Доставка',
  },
  ru: {
    new: 'Новый заказ',
    cancelled: 'Клиент отменил заказ',
    pickup: 'Самовывоз',
    shipping: 'Доставка',
  },
  tr: {
    new: 'Yeni sipariş',
    cancelled: 'Müşteri siparişi iptal etti',
    pickup: 'Teslim alma',
    shipping: 'Kargo',
  },
  sq: {
    new: 'Porosi e re',
    cancelled: 'Klienti anuloi porosinë',
    pickup: 'Tërheqja',
    shipping: 'Dërgesa',
  },
};

/** Owner 27.12.2026: «Новый сертификат: Adam, 200 zł, ждёт оплаты» (the first name only). */
export const VOUCHER_ORDER_WORDS: Record<Locale, { title: string; waiting: string }> = {
  pl: { title: 'Nowa karta podarunkowa', waiting: 'czeka na płatność' },
  en: { title: 'New gift voucher', waiting: 'waiting for payment' },
  uk: { title: 'Новий сертифікат', waiting: 'чекає на оплату' },
  ru: { title: 'Новый сертификат', waiting: 'ждёт оплаты' },
  tr: { title: 'Yeni hediye çeki', waiting: 'ödeme bekliyor' },
  sq: { title: 'Kupon i ri dhuratë', waiting: 'pret pagesën' },
};
