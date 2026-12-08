import { DICTIONARIES, LOCALES, type Dictionary } from '../i18n';

const labels = {
  pl: {
    copy: 'Kopiuj',
    manual: 'Zaznacz link powyżej i skopiuj go ręcznie.',
    embedHint: 'Wklej kod przed </body> na swojej stronie.',
  },
  en: {
    copy: 'Copy',
    manual: 'Select the link above and copy it manually.',
    embedHint: 'Paste the code before </body> on your website.',
  },
  uk: {
    copy: 'Копіювати',
    manual: 'Виділіть посилання вище та скопіюйте його вручну.',
    embedHint: 'Вставте код перед </body> на своєму сайті.',
  },
  ru: {
    copy: 'Копировать',
    manual: 'Выделите ссылку выше и скопируйте её вручную.',
    embedHint: 'Вставьте код перед </body> на своём сайте.',
  },
};

export function bookingLinkLabels(t: Dictionary) {
  return labels[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}
