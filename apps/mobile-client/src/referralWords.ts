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
  lt: {
    title: 'Pakvieskite draugą',
    terms: 'Draugas gaus −{percent} pirmam vizitui.\nJūs gausite {amount} bonusais po šio vizito.',
    termsWithoutPercent:
      'Draugas gaus nuolaidą pirmam vizitui.\nJūs gausite {amount} bonusais po šio vizito.',
    shareWithoutPercent:
      '{salon}: su mano kodu {code} gausite nuolaidą pirmam vizitui. Rezervuokite internetu: {url}',
    yourCode: 'Jūsų kodas',
    share: 'Dalytis',
    copy: 'Kopijuoti',
    copied: 'Kodas nukopijuotas.',
    textCopied: 'Tekstas su kodu nukopijuotas.',
    failed: 'Nepavyko. Nusirašykite kodą: {code}',
    shareText:
      '{salon}: su mano kodu {code} gausite −{percent} pirmam vizitui. Rezervuokite internetu: {url}',
    friends: 'Kas atėjo su mano kodu',
    friend: 'Draugas',
    visited: 'vizitas {date}',
    booked: 'vizitas rezervuotas {date}',
    waiting: 'laukiame vizito',
  },
  de: {
    title: 'Freunde einladen',
    terms:
      'Ihr Freund erhält −{percent} auf den ersten Termin.\nSie erhalten danach {amount} als Bonus.',
    termsWithoutPercent:
      'Ihr Freund erhält Rabatt auf den ersten Termin.\nSie erhalten danach {amount} als Bonus.',
    shareWithoutPercent:
      '{salon}: Mit meinem Code {code} gibt es Rabatt auf den ersten Termin. Online buchen: {url}',
    yourCode: 'Ihr Code',
    share: 'Teilen',
    copy: 'Kopieren',
    copied: 'Code kopiert.',
    textCopied: 'Text mit dem Code kopiert.',
    failed: 'Das hat nicht geklappt. Notieren Sie den Code: {code}',
    shareText:
      '{salon}: Mit meinem Code {code} gibt es −{percent} auf den ersten Termin. Online buchen: {url}',
    friends: 'Wer mit meinem Code kam',
    friend: 'Freund/in',
    visited: 'Termin am {date}',
    booked: 'Termin gebucht für {date}',
    waiting: 'wir warten auf den Termin',
  },
  fr: {
    title: 'Inviter un ami',
    terms:
      'Votre ami profite de −{percent} sur son premier rendez-vous.\nVous recevez ensuite {amount} en bonus.',
    termsWithoutPercent:
      'Votre ami profite d’une remise sur son premier rendez-vous.\nVous recevez ensuite {amount} en bonus.',
    shareWithoutPercent:
      '{salon} : avec mon code {code}, vous avez une remise sur le premier rendez-vous. Réservez en ligne : {url}',
    yourCode: 'Votre code',
    share: 'Partager',
    copy: 'Copier',
    copied: 'Code copié.',
    textCopied: 'Texte avec le code copié.',
    failed: 'Échec. Notez le code : {code}',
    shareText:
      '{salon} : avec mon code {code}, vous avez −{percent} sur le premier rendez-vous. Réservez en ligne : {url}',
    friends: 'Venus avec mon code',
    friend: 'Un ami',
    visited: 'rendez-vous le {date}',
    booked: 'rendez-vous prévu le {date}',
    waiting: 'en attente du rendez-vous',
  },
  es: {
    title: 'Recomiende a un amigo',
    terms:
      'Su amigo tendrá −{percent} en la primera cita.\nUsted recibirá {amount} en bonus después de esa cita.',
    termsWithoutPercent:
      'Su amigo tendrá un descuento en la primera cita.\nUsted recibirá {amount} en bonus después de esa cita.',
    shareWithoutPercent:
      '{salon}: con mi código {code} hay descuento en la primera cita. Reserva en línea: {url}',
    yourCode: 'Su código',
    share: 'Compartir',
    copy: 'Copiar',
    copied: 'Código copiado.',
    textCopied: 'Texto con el código copiado.',
    failed: 'No ha funcionado. Anote el código: {code}',
    shareText:
      '{salon}: con mi código {code} hay −{percent} en la primera cita. Reserva en línea: {url}',
    friends: 'Quién vino con mi código',
    friend: 'Amigo/a',
    visited: 'cita el {date}',
    booked: 'cita reservada para el {date}',
    waiting: 'esperando la cita',
  },
  it: {
    title: 'Invita un amico',
    terms:
      'Il Suo amico avrà −{percent} sul primo appuntamento.\nLei riceverà {amount} in bonus dopo quell’appuntamento.',
    termsWithoutPercent:
      'Il Suo amico avrà uno sconto sul primo appuntamento.\nLei riceverà {amount} in bonus dopo quell’appuntamento.',
    shareWithoutPercent:
      '{salon}: con il mio codice {code} c’è uno sconto sul primo appuntamento. Prenota online: {url}',
    yourCode: 'Il Suo codice',
    share: 'Condividi',
    copy: 'Copia',
    copied: 'Codice copiato.',
    textCopied: 'Testo con il codice copiato.',
    failed: 'Non riuscito. Annoti il codice: {code}',
    shareText:
      '{salon}: con il mio codice {code} c’è −{percent} sul primo appuntamento. Prenota online: {url}',
    friends: 'Chi è venuto con il mio codice',
    friend: 'Amico/a',
    visited: 'appuntamento il {date}',
    booked: 'appuntamento fissato per il {date}',
    waiting: 'in attesa dell’appuntamento',
  },
  pt: {
    title: 'Convidar um amigo',
    terms:
      'O seu amigo tem −{percent} na primeira marcação.\nDepois dela, recebe {amount} em bónus.',
    termsWithoutPercent:
      'O seu amigo tem desconto na primeira marcação.\nDepois dela, recebe {amount} em bónus.',
    shareWithoutPercent:
      '{salon}: com o meu código {code} há desconto na primeira marcação. Marcação online: {url}',
    yourCode: 'O seu código',
    share: 'Partilhar',
    copy: 'Copiar',
    copied: 'Código copiado.',
    textCopied: 'Texto com o código copiado.',
    failed: 'Não resultou. Anote o código: {code}',
    shareText:
      '{salon}: com o meu código {code} há −{percent} na primeira marcação. Marcação online: {url}',
    friends: 'Quem veio com o meu código',
    friend: 'Amigo/a',
    visited: 'marcação de {date}',
    booked: 'marcação feita para {date}',
    waiting: 'à espera da marcação',
  },
} satisfies Record<Locale, Record<string, string>>;
