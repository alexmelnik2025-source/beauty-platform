import type { ShareResult } from '../share';
import { DICTIONARIES, LOCALES, type Dictionary } from '../i18n';

const labels = {
  pl: {
    shared: 'Otwarto menu udostępniania.',
    cancelled: 'Anulowano udostępnianie.',
    copy: 'Kopiuj',
    manual: 'Zaznacz link powyżej i skopiuj go ręcznie.',
    embedHint: 'Wklej kod przed </body> na swojej stronie.',
  },
  en: {
    shared: 'Share menu opened.',
    cancelled: 'Sharing cancelled.',
    copy: 'Copy',
    manual: 'Select the link above and copy it manually.',
    embedHint: 'Paste the code before </body> on your website.',
  },
  uk: {
    shared: 'Відкрито меню поширення.',
    cancelled: 'Поширення скасовано.',
    copy: 'Копіювати',
    manual: 'Виділіть посилання вище та скопіюйте його вручну.',
    embedHint: 'Вставте код перед </body> на своєму сайті.',
  },
  ru: {
    shared: 'Открыто меню отправки.',
    cancelled: 'Отправка отменена.',
    copy: 'Копировать',
    manual: 'Выделите ссылку выше и скопируйте её вручную.',
    embedHint: 'Вставьте код перед </body> на своём сайте.',
  },
};

export function bookingLinkLabels(t: Dictionary) {
  return labels[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}

export function shareFeedback(t: Dictionary, result: ShareResult, copied: string, failed: string) {
  if (result === 'copied') return copied;
  if (result === 'failed') return failed;
  return bookingLinkLabels(t)[result];
}
