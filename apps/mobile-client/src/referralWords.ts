import type { Locale } from './api';

/** "Refer a friend" in the client app: the card in "My bonuses". */
export const referralWords = {
  pl: {
    title: 'Poleć znajomego',
    terms:
      'Znajomy dostanie −{percent} na pierwszą wizytę.\nTy — {amount} w bonusach po tej wizycie.',
    termsWithoutPercent:
      'Znajomy dostanie rabat na pierwszą wizytę.\nTy — {amount} w bonusach po tej wizycie.',
    shareWithoutPercent:
      '{salon}: z moim kodem {code} dostaniesz rabat na pierwszą wizytę. Umów się online: {url}',
    yourCode: 'Twój kod',
    share: 'Udostępnij',
    copy: 'Kopiuj',
    copied: 'Kod skopiowany.',
    textCopied: 'Tekst z kodem skopiowany.',
    failed: 'Nie udało się. Przepisz kod: {code}',
    shareText:
      '{salon}: z moim kodem {code} dostaniesz −{percent} na pierwszą wizytę. Umów się online: {url}',
    friends: 'Kto przyszedł z mojego kodu',
    friend: 'Znajomy',
    visited: 'wizyta {date}',
    booked: 'wizyta umówiona na {date}',
    waiting: 'czekamy na wizytę',
  },
  en: {
    title: 'Refer a friend',
    terms:
      'Your friend gets −{percent} on the first visit.\nYou get {amount} in bonuses after that visit.',
    termsWithoutPercent:
      'Your friend gets a discount on the first visit.\nYou get {amount} in bonuses after that visit.',
    shareWithoutPercent:
      '{salon}: use my code {code} for a discount on your first visit. Book online: {url}',
    yourCode: 'Your code',
    share: 'Share',
    copy: 'Copy',
    copied: 'Code copied.',
    textCopied: 'The text with the code is copied.',
    failed: 'That did not work. Copy the code by hand: {code}',
    shareText:
      '{salon}: with my code {code} you get −{percent} on your first visit. Book online: {url}',
    friends: 'Who came with my code',
    friend: 'A friend',
    visited: 'visit on {date}',
    booked: 'visit booked for {date}',
    waiting: 'waiting for the visit',
  },
  uk: {
    title: 'Приведи друга',
    terms: 'Друг отримає −{percent} на перший візит.\nВи — {amount} бонусами після цього візиту.',
    termsWithoutPercent:
      'Друг отримає знижку на перший візит.\nВи — {amount} бонусами після цього візиту.',
    shareWithoutPercent:
      '{salon}: з моїм кодом {code} ви отримаєте знижку на перший візит. Запис онлайн: {url}',
    yourCode: 'Ваш код',
    share: 'Поділитися',
    copy: 'Копіювати',
    copied: 'Код скопійовано.',
    textCopied: 'Текст із кодом скопійовано.',
    failed: 'Не вдалося. Перепишіть код: {code}',
    shareText:
      '{salon}: з моїм кодом {code} ви отримаєте −{percent} на перший візит. Запис онлайн: {url}',
    friends: 'Хто прийшов за моїм кодом',
    friend: 'Друг',
    visited: 'візит {date}',
    booked: 'запис на {date}',
    waiting: 'чекаємо візиту',
  },
  ru: {
    title: 'Приведи друга',
    terms: 'Друг получит −{percent} на первый визит.\nВы — {amount} бонусами после этого визита.',
    termsWithoutPercent:
      'Друг получит скидку на первый визит.\nВы — {amount} бонусами после этого визита.',
    shareWithoutPercent:
      '{salon}: с моим кодом {code} вы получите скидку на первый визит. Запись онлайн: {url}',
    yourCode: 'Ваш код',
    share: 'Поделиться',
    copy: 'Копировать',
    copied: 'Код скопирован.',
    textCopied: 'Текст с кодом скопирован.',
    failed: 'Не получилось. Перепишите код: {code}',
    shareText:
      '{salon}: с моим кодом {code} вы получите −{percent} на первый визит. Запись онлайн: {url}',
    friends: 'Кто пришёл по моему коду',
    friend: 'Друг',
    visited: 'визит {date}',
    booked: 'запись на {date}',
    waiting: 'ждём визита',
  },
  tr: {
    title: 'Arkadaşını getir',
    terms:
      'Arkadaşınız ilk ziyarette −{percent} indirim alır.\nSiz bu ziyaretten sonra {amount} bonus kazanırsınız.',
    termsWithoutPercent:
      'Arkadaşınız ilk ziyarette indirim alır.\nSiz bu ziyaretten sonra {amount} bonus kazanırsınız.',
    shareWithoutPercent:
      '{salon}: {code} kodumla ilk ziyaretinizde indirim alırsınız. Online randevu: {url}',
    yourCode: 'Kodunuz',
    share: 'Paylaş',
    copy: 'Kopyala',
    copied: 'Kod kopyalandı.',
    textCopied: 'Kodun bulunduğu metin kopyalandı.',
    failed: 'Olmadı. Kodu elle yazın: {code}',
    shareText:
      '{salon}: {code} kodumla ilk ziyaretinizde −{percent} indirim alırsınız. Online randevu: {url}',
    friends: 'Kodumla gelenler',
    friend: 'Arkadaş',
    visited: 'ziyaret: {date}',
    booked: 'randevu: {date}',
    waiting: 'ziyaret bekleniyor',
  },
  sq: {
    title: 'Sill një mik',
    terms:
      'Miku juaj merr −{percent} në vizitën e parë.\nJu merrni {amount} bonus pas kësaj vizite.',
    termsWithoutPercent:
      'Miku juaj merr zbritje në vizitën e parë.\nJu merrni {amount} bonus pas kësaj vizite.',
    shareWithoutPercent:
      '{salon}: me kodin tim {code} merrni zbritje në vizitën e parë. Rezervoni online: {url}',
    yourCode: 'Kodi juaj',
    share: 'Ndaj',
    copy: 'Kopjo',
    copied: 'Kodi u kopjua.',
    textCopied: 'Teksti me kodin u kopjua.',
    failed: 'Nuk u arrit. Shkruajeni kodin me dorë: {code}',
    shareText:
      '{salon}: me kodin tim {code} merrni −{percent} në vizitën e parë. Rezervoni online: {url}',
    friends: 'Kush erdhi me kodin tim',
    friend: 'Mik',
    visited: 'vizita më {date}',
    booked: 'vizitë e rezervuar për {date}',
    waiting: 'presim vizitën',
  },
} satisfies Record<Locale, Record<string, string>>;
