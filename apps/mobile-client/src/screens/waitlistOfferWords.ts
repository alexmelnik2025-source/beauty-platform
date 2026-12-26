import type { Locale } from '../api';

export const waitlistOfferWords = {
  pl: {
    wholeDay: 'cały dzień',
    offerCard: 'Zwolnił się termin {day}, {time} — potwierdź do {until}',
    offerLeft: 'Zostało {min} min',
    offerGone: 'Czas na potwierdzenie minął — termin dostanie następna osoba. Zostajesz na liście.',
    confirm: 'Potwierdź',
    decline: 'Odrzuć',
    declinedStay: 'Odrzucono. Zostajesz na liście — damy znać o innym terminie.',
  },
  en: {
    wholeDay: 'whole day',
    offerCard: 'A time has freed up: {day}, {time} — confirm by {until}',
    offerLeft: '{min} min left',
    offerGone: 'The time to confirm has passed — the next person gets it. You stay on the list.',
    confirm: 'Confirm',
    decline: 'Decline',
    declinedStay: 'Declined. You stay on the list — we will let you know about another time.',
  },
  uk: {
    wholeDay: 'увесь день',
    offerCard: 'Звільнився час {day}, {time} — підтвердіть до {until}',
    offerLeft: 'На підтвердження: {min} хв',
    offerGone: 'Час на підтвердження минув — час отримає наступна людина. Ви залишаєтеся в списку.',
    confirm: 'Підтвердити',
    decline: 'Відмовитися',
    declinedStay: 'Відмовлено. Ви залишаєтеся в списку — повідомимо про інший час.',
  },
  ru: {
    wholeDay: 'весь день',
    offerCard: 'Освободилось время {day}, {time} — подтвердите до {until}',
    offerLeft: 'На подтверждение: {min} мин',
    offerGone:
      'Время на подтверждение истекло — время получит следующий человек. Вы остаётесь в списке.',
    confirm: 'Подтвердить',
    decline: 'Отказаться',
    declinedStay: 'Отказ принят. Вы остаётесь в списке — сообщим о другом времени.',
  },
  tr: {
    wholeDay: 'tüm gün',
    offerCard: 'Bir saat boşaldı: {day}, {time} — {until} saatine kadar onaylayın',
    offerLeft: '{min} dk kaldı',
    offerGone: 'Onay süresi doldu — saat bir sonraki kişiye verilecek. Listede kalıyorsunuz.',
    confirm: 'Onayla',
    decline: 'Reddet',
    declinedStay: 'Reddedildi. Listede kalıyorsunuz — başka bir saat için haber vereceğiz.',
  },
  sq: {
    wholeDay: 'gjithë ditën',
    offerCard: 'U lirua një orar {day}, {time} — konfirmoni deri në {until}',
    offerLeft: 'Koha e mbetur: {min} min',
    offerGone: 'Koha për konfirmim kaloi — orarin do ta marrë personi tjetër. Mbeteni në listë.',
    confirm: 'Konfirmo',
    decline: 'Refuzo',
    declinedStay: 'U refuzua. Mbeteni në listë — do t’ju njoftojmë për një orar tjetër.',
  },
} satisfies Record<Locale, Record<string, string>>;
