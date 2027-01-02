import type { Locale } from '../../api';

/** A client who is not signed in: the details after the time, and the code that books the visit. */
export interface GuestWords {
  lastStep: string;
  enterCode: string;
  /** Under the e-mail field. */
  codeByEmail: string;
  resendIn: string;
  codeBooks: string;
}

export const guestWords: Record<Locale, GuestWords> = {
  pl: {
    lastStep: 'Ostatni krok',
    enterCode: 'Wpisz kod',
    codeByEmail: 'Wyślemy kod na e-mail. Hasło nie jest potrzebne.',
    resendIn: 'Wyślij ponownie za {time}',
    codeBooks: 'Po wpisaniu kodu wizyta zostanie umówiona. Nic więcej nie trzeba klikać.',
  },
  en: {
    lastStep: 'Last step',
    enterCode: 'Enter the code',
    codeByEmail: 'We will email you a code. No password needed.',
    resendIn: 'Send again in {time}',
    codeBooks: 'Once you enter the code, your visit is booked. Nothing else to tap.',
  },
  uk: {
    lastStep: 'Останній крок',
    enterCode: 'Введіть код',
    codeByEmail: 'Надішлемо код на e-mail. Пароль не потрібен.',
    resendIn: 'Надіслати ще раз через {time}',
    codeBooks: 'Після введення коду візит буде записано. Більше нічого натискати не треба.',
  },
  ru: {
    lastStep: 'Последний шаг',
    enterCode: 'Введите код',
    codeByEmail: 'Отправим код на e-mail. Пароль не нужен.',
    resendIn: 'Отправить ещё раз через {time}',
    codeBooks: 'После ввода кода визит будет записан. Больше ничего нажимать не нужно.',
  },
  tr: {
    lastStep: 'Son adım',
    enterCode: 'Kodu girin',
    codeByEmail: 'E-postanıza bir kod göndereceğiz. Şifre gerekmez.',
    resendIn: '{time} sonra tekrar gönder',
    codeBooks: 'Kodu girdiğinizde randevunuz alınır. Başka bir şeye dokunmanız gerekmez.',
  },
  sq: {
    lastStep: 'Hapi i fundit',
    enterCode: 'Shkruani kodin',
    codeByEmail: 'Do t’ju dërgojmë një kod me e-mail. Nuk duhet fjalëkalim.',
    resendIn: 'Dërgo përsëri pas {time}',
    codeBooks: 'Pasi të shkruani kodin, vizita rezervohet. Nuk duhet të shtypni asgjë tjetër.',
  },
  lt: {
    lastStep: 'Paskutinis žingsnis',
    enterCode: 'Įveskite kodą',
    codeByEmail: 'Kodą atsiųsime el. paštu. Slaptažodžio nereikia.',
    resendIn: 'Siųsti dar kartą po {time}',
    codeBooks: 'Įvedus kodą vizitas bus užregistruotas. Daugiau nieko spausti nereikia.',
  },
  de: {
    lastStep: 'Letzter Schritt',
    enterCode: 'Code eingeben',
    codeByEmail: 'Wir senden dir einen Code per E-Mail. Kein Passwort nötig.',
    resendIn: 'Erneut senden in {time}',
    codeBooks: 'Nach Eingabe des Codes ist der Termin gebucht. Mehr musst du nicht tippen.',
  },
  fr: {
    lastStep: 'Dernière étape',
    enterCode: 'Saisissez le code',
    codeByEmail: 'Nous enverrons un code par e-mail. Aucun mot de passe n’est nécessaire.',
    resendIn: 'Renvoyer dans {time}',
    codeBooks: 'Une fois le code saisi, le rendez-vous est réservé. Rien d’autre à faire.',
  },
  es: {
    lastStep: 'Último paso',
    enterCode: 'Introduce el código',
    codeByEmail: 'Te enviaremos un código por correo. No hace falta contraseña.',
    resendIn: 'Enviar de nuevo en {time}',
    codeBooks: 'Al introducir el código, la cita queda reservada. No hay que pulsar nada más.',
  },
  it: {
    lastStep: 'Ultimo passaggio',
    enterCode: 'Inserisci il codice',
    codeByEmail: 'Ti invieremo un codice via e-mail. La password non serve.',
    resendIn: 'Invia di nuovo tra {time}',
    codeBooks: 'Inserito il codice, l’appuntamento è prenotato. Non serve toccare altro.',
  },
  pt: {
    lastStep: 'Último passo',
    enterCode: 'Introduza o código',
    codeByEmail: 'Enviaremos um código por e-mail. Não é necessária palavra-passe.',
    resendIn: 'Enviar novamente em {time}',
    codeBooks:
      'Depois de introduzir o código, a visita fica marcada. Não é preciso tocar em mais nada.',
  },
  lv: {
    lastStep: 'Pēdējais solis',
    enterCode: 'Ievadiet kodu',
    codeByEmail: 'Nosūtīsim kodu uz e-pastu. Parole nav vajadzīga.',
    resendIn: 'Sūtīt vēlreiz pēc {time}',
    codeBooks: 'Pēc koda ievadīšanas vizīte būs pierakstīta. Nekas vairāk nav jāspiež.',
  },
  et: {
    lastStep: 'Viimane samm',
    enterCode: 'Sisesta kood',
    codeByEmail: 'Saadame koodi e-postiga. Parooli pole vaja.',
    resendIn: 'Saada uuesti {time} pärast',
    codeBooks: 'Pärast koodi sisestamist on visiit broneeritud. Rohkem pole vaja midagi vajutada.',
  },
  cs: {
    lastStep: 'Poslední krok',
    enterCode: 'Zadejte kód',
    codeByEmail: 'Kód pošleme e-mailem. Heslo není potřeba.',
    resendIn: 'Poslat znovu za {time}',
    codeBooks: 'Po zadání kódu bude návštěva objednána. Nic dalšího není třeba mačkat.',
  },
  sk: {
    lastStep: 'Posledný krok',
    enterCode: 'Zadajte kód',
    codeByEmail: 'Kód pošleme e-mailom. Heslo nie je potrebné.',
    resendIn: 'Poslať znova o {time}',
    codeBooks: 'Po zadaní kódu bude návšteva objednaná. Nič ďalšie netreba stláčať.',
  },
  nl: {
    lastStep: 'Laatste stap',
    enterCode: 'Voer de code in',
    codeByEmail: 'We sturen je een code per e-mail. Een wachtwoord is niet nodig.',
    resendIn: 'Opnieuw sturen over {time}',
    codeBooks: 'Zodra je de code invoert, is de afspraak gemaakt. Verder hoef je niets te tikken.',
  },
  ro: {
    lastStep: 'Ultimul pas',
    enterCode: 'Introduceți codul',
    codeByEmail: 'Trimitem un cod pe e-mail. Nu este nevoie de parolă.',
    resendIn: 'Retrimite în {time}',
    codeBooks: 'După introducerea codului, vizita este programată. Nu mai trebuie apăsat nimic.',
  },
  bg: {
    lastStep: 'Последна стъпка',
    enterCode: 'Въведете кода',
    codeByEmail: 'Ще изпратим код на имейла. Не е нужна парола.',
    resendIn: 'Изпрати отново след {time}',
    codeBooks: 'След въвеждане на кода посещението е запазено. Не е нужно да натискате друго.',
  },
  hr: {
    lastStep: 'Posljednji korak',
    enterCode: 'Unesite kod',
    codeByEmail: 'Poslat ćemo kod e-poštom. Lozinka nije potrebna.',
    resendIn: 'Pošalji ponovno za {time}',
    codeBooks: 'Nakon unosa koda posjet je rezerviran. Ne trebate dodirnuti ništa više.',
  },
  sl: {
    lastStep: 'Zadnji korak',
    enterCode: 'Vnesite kodo',
    codeByEmail: 'Kodo pošljemo po e-pošti. Geslo ni potrebno.',
    resendIn: 'Pošlji znova čez {time}',
    codeBooks: 'Po vnosu kode je obisk rezerviran. Ničesar več ni treba pritisniti.',
  },
  da: {
    lastStep: 'Sidste trin',
    enterCode: 'Indtast koden',
    codeByEmail: 'Vi sender en kode på e-mail. Ingen adgangskode nødvendig.',
    resendIn: 'Send igen om {time}',
    codeBooks: 'Når du har indtastet koden, er besøget booket. Du skal ikke trykke på mere.',
  },
  sv: {
    lastStep: 'Sista steget',
    enterCode: 'Ange koden',
    codeByEmail: 'Vi skickar en kod via e-post. Inget lösenord behövs.',
    resendIn: 'Skicka igen om {time}',
    codeBooks: 'När du har angett koden är besöket bokat. Du behöver inte trycka på något mer.',
  },
  fi: {
    lastStep: 'Viimeinen vaihe',
    enterCode: 'Syötä koodi',
    codeByEmail: 'Lähetämme koodin sähköpostiin. Salasanaa ei tarvita.',
    resendIn: 'Lähetä uudelleen: {time}',
    codeBooks: 'Kun syötät koodin, käynti on varattu. Muuta ei tarvitse painaa.',
  },
  el: {
    lastStep: 'Τελευταίο βήμα',
    enterCode: 'Πληκτρολογήστε τον κωδικό',
    codeByEmail: 'Θα στείλουμε έναν κωδικό με e-mail. Δεν χρειάζεται συνθηματικό.',
    resendIn: 'Αποστολή ξανά σε {time}',
    codeBooks: 'Μόλις βάλετε τον κωδικό, το ραντεβού κλείνεται. Δεν χρειάζεται τίποτα άλλο.',
  },
  hu: {
    lastStep: 'Utolsó lépés',
    enterCode: 'Írja be a kódot',
    codeByEmail: 'A kódot e-mailben küldjük. Jelszó nem kell.',
    resendIn: 'Újraküldés: {time}',
    codeBooks: 'A kód beírása után az időpont le van foglalva. Mást nem kell megnyomni.',
  },
};
