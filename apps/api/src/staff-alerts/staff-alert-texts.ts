import type { Locale } from '../generated/prisma/client';

/**
 * Automation (owner 08.12.2026): the words of the salon's own alerts — the push title and the
 * short lines under it, in the language of the person's account. They show on a lock screen,
 * so they carry what the feed (🔔) shows and nothing more: no phone, no email.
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
    syncFailedBody: '{failures} nieudane próby z rzędu · {code}',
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
    syncFailedBody: '{failures} невдалі спроби поспіль · {code}',
    lowStockTitle: 'Закінчується: {name}',
    lowStockBody: 'Залишилось: {stock} шт. (поріг {threshold})',
    approvalTitle: 'Запис чекає на підтвердження',
    approvalBody: 'Чекає {hours} год.',
    syncMailSubject: 'Base: синхронізація товарів не працює — {salon}',
    syncMailText:
      'Добрий день,\n\nоновлення цін і залишків з Base не вдалося {failures} рази поспіль (остання помилка: {code}). Ціни й залишки в застосунку можуть бути неактуальні.\n\nПеревірте підключення: {link}\n\nЦей лист приходить один раз на кожну серію помилок. Вимкнути можна в застосунку: Сповіщення → Налаштування сповіщень.',
  },
  ru: {
    morningTitle: 'План дня',
    morningMineTitle: 'Ваш день',
    visits: 'Визиты',
    newClients: 'Новые клиенты',
    prepare: 'Подготовить',
    unclosedTitle: 'Незакрытые визиты: {count}',
    syncFailedTitle: 'Base: синхронизация не работает',
    syncFailedBody: '{failures} неудачные попытки подряд · {code}',
    lowStockTitle: 'Заканчивается: {name}',
    lowStockBody: 'Осталось: {stock} шт. (порог {threshold})',
    approvalTitle: 'Запись ждёт подтверждения',
    approvalBody: 'Ждёт {hours} ч.',
    syncMailSubject: 'Base: синхронизация товаров не работает — {salon}',
    syncMailText:
      'Добрый день,\n\nобновление цен и остатков из Base не удалось {failures} раза подряд (последняя ошибка: {code}). Цены и остатки в приложении могут быть неактуальны.\n\nПроверьте подключение: {link}\n\nЭто письмо приходит один раз на каждую серию ошибок. Отключить можно в приложении: Уведомления → Настройки уведомлений.',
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
