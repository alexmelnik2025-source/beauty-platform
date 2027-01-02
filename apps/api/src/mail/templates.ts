import type { Locale } from '../generated/prisma/client';

interface Template {
  subject: string;
  text: (name: string, link: string, token: string) => string;
}

// Plain-text templates. Polish is the legally binding language; other versions
// must be proofread by a native speaker before beta (see spec).
const verifyEmail: Record<Locale, Template> = {
  pl: {
    subject: 'Potwierdź adres e-mail',
    text: (name, link, token) =>
      `Cześć ${name},\n\nPotwierdź swój adres e-mail, otwierając link (ważny 24 godziny):\n${link}\n\nKod: ${token}\n\nJeśli to nie Ty zakładałeś konto, zignoruj tę wiadomość.`,
  },
  uk: {
    subject: 'Підтвердіть адресу електронної пошти',
    text: (name, link, token) =>
      `Вітаємо, ${name}!\n\nПідтвердіть свою адресу, відкривши посилання (дійсне 24 години):\n${link}\n\nКод: ${token}\n\nЯкщо ви не створювали акаунт, просто проігноруйте цей лист.`,
  },
  ru: {
    subject: 'Подтвердите адрес электронной почты',
    text: (name, link, token) =>
      `Здравствуйте, ${name}!\n\nПодтвердите свой адрес, открыв ссылку (действует 24 часа):\n${link}\n\nКод: ${token}\n\nЕсли вы не создавали аккаунт, просто проигнорируйте это письмо.`,
  },
  en: {
    subject: 'Confirm your email address',
    text: (name, link, token) =>
      `Hi ${name},\n\nConfirm your email address by opening this link (valid for 24 hours):\n${link}\n\nCode: ${token}\n\nIf you did not create an account, ignore this email.`,
  },
  tr: {
    subject: 'E-posta adresinizi onaylayın',
    text: (name, link, token) =>
      `Merhaba ${name},\n\nE-posta adresinizi onaylamak için bağlantıyı açın (24 saat geçerli):\n${link}\n\nKod: ${token}\n\nHesap oluşturmadıysanız bu e-postayı dikkate almayın.`,
  },
  sq: {
    subject: 'Konfirmoni adresën e emailit',
    text: (name, link, token) =>
      `Përshëndetje ${name},\n\nKonfirmoni adresën tuaj të emailit duke hapur lidhjen (e vlefshme 24 orë):\n${link}\n\nKodi: ${token}\n\nNëse nuk keni krijuar llogari, injorojeni këtë email.`,
  },
  lt: {
    subject: 'Patvirtinkite el. pašto adresą',
    text: (name, link, token) =>
      `Sveiki, ${name}!\n\nPatvirtinkite savo el. pašto adresą atidarę nuorodą (galioja 24 valandas):\n${link}\n\nKodas: ${token}\n\nJei paskyros nekūrėte, nekreipkite dėmesio į šį laišką.`,
  },
  de: {
    subject: 'Bestätigen Sie Ihre E-Mail-Adresse',
    text: (name, link, token) =>
      `Guten Tag ${name},\n\nbestätigen Sie Ihre E-Mail-Adresse, indem Sie diesen Link öffnen (24 Stunden gültig):\n${link}\n\nCode: ${token}\n\nFalls Sie kein Konto erstellt haben, ignorieren Sie diese E-Mail.`,
  },
  fr: {
    subject: 'Confirmez votre adresse e-mail',
    text: (name, link, token) =>
      `Bonjour ${name},\n\nConfirmez votre adresse e-mail en ouvrant ce lien (valable 24 heures)\u00a0:\n${link}\n\nCode\u00a0: ${token}\n\nSi vous n’avez pas créé de compte, ignorez cet e-mail.`,
  },
  es: {
    subject: 'Confirme su correo electrónico',
    text: (name, link, token) =>
      `Hola, ${name}:\n\nConfirme su correo electrónico abriendo este enlace (válido durante 24 horas):\n${link}\n\nCódigo: ${token}\n\nSi no ha creado una cuenta, ignore este correo.`,
  },
  it: {
    subject: 'Confermi il Suo indirizzo e-mail',
    text: (name, link, token) =>
      `Buongiorno ${name},\n\nconfermi il Suo indirizzo e-mail aprendo questo link (valido 24 ore):\n${link}\n\nCodice: ${token}\n\nSe non ha creato un account, ignori questa e-mail.`,
  },
  pt: {
    subject: 'Confirme o seu e-mail',
    text: (name, link, token) =>
      `Olá, ${name}!\n\nConfirme o seu e-mail abrindo esta ligação (válida durante 24 horas):\n${link}\n\nCódigo: ${token}\n\nSe não criou uma conta, ignore este e-mail.`,
  },
  lv: {
    subject: 'Apstipriniet e-pasta adresi',
    text: (name, link, token) =>
      `Labdien, ${name}!\n\nApstipriniet savu e-pasta adresi, atverot šo saiti (derīga 24 stundas):\n${link}\n\nKods: ${token}\n\nJa Jūs neveidojāt kontu, neņemiet vērā šo ziņu.`,
  },
  et: {
    subject: 'Kinnitage oma e-posti aadress',
    text: (name, link, token) =>
      `Tere, ${name}!\n\nKinnitage oma e-posti aadress, avades lingi (kehtib 24 tundi):\n${link}\n\nKood: ${token}\n\nKui teie kontot ei loonud, jätke see kiri tähelepanuta.`,
  },
  cs: {
    subject: 'Potvrďte e-mailovou adresu',
    text: (name, link, token) =>
      `Dobrý den, ${name},\n\npotvrďte svou e-mailovou adresu otevřením odkazu (platí 24 hodin):\n${link}\n\nKód: ${token}\n\nPokud jste účet nezakládali, zprávu ignorujte.`,
  },
  sk: {
    subject: 'Potvrďte e-mailovú adresu',
    text: (name, link, token) =>
      `Dobrý deň, ${name},\n\npotvrďte svoju e-mailovú adresu otvorením odkazu (platí 24 hodín):\n${link}\n\nKód: ${token}\n\nAk ste si účet nevytvorili, túto správu ignorujte.`,
  },
  nl: {
    subject: 'Bevestig je e-mailadres',
    text: (name, link, token) =>
      `Hallo ${name},\n\nBevestig je e-mailadres door deze link te openen (24 uur geldig):\n${link}\n\nCode: ${token}\n\nHeb je geen account aangemaakt? Dan kun je deze e-mail negeren.`,
  },
  ro: {
    subject: 'Confirmați adresa de e-mail',
    text: (name, link, token) =>
      `Bună ziua, ${name},\n\nConfirmați adresa de e-mail deschizând acest link (valabil 24 de ore):\n${link}\n\nCod: ${token}\n\nDacă nu ați creat un cont, ignorați acest mesaj.`,
  },
  bg: {
    subject: 'Потвърдете имейл адреса си',
    text: (name, link, token) =>
      `Здравейте, ${name}!\n\nПотвърдете имейл адреса си, като отворите този линк (валиден 24 часа):\n${link}\n\nКод: ${token}\n\nАко не сте създавали акаунт, не обръщайте внимание на това съобщение.`,
  },
  hr: {
    subject: 'Potvrdite e-mail adresu',
    text: (name, link, token) =>
      `Pozdrav, ${name}!\n\nPotvrdite svoju e-mail adresu otvaranjem poveznice (vrijedi 24 sata):\n${link}\n\nKod: ${token}\n\nAko niste vi otvorili račun, zanemarite ovu poruku.`,
  },
  sl: {
    subject: 'Potrdite svoj e-poštni naslov',
    text: (name, link, token) =>
      `Pozdravljeni, ${name},\n\nsvoj e-poštni naslov potrdite tako, da odprete to povezavo (velja 24 ur):\n${link}\n\nKoda: ${token}\n\nČe računa niste ustvarili vi, prezrite to sporočilo.`,
  },
  da: {
    subject: 'Bekræft din e-mailadresse',
    text: (name, link, token) =>
      `Hej ${name}\n\nBekræft din e-mailadresse ved at åbne dette link (gælder i 24 timer):\n${link}\n\nKode: ${token}\n\nHvis du ikke har oprettet en konto, kan du se bort fra denne mail.`,
  },
  sv: {
    subject: 'Bekräfta din e-postadress',
    text: (name, link, token) =>
      `Hej ${name}!\n\nBekräfta din e-postadress genom att öppna länken (gäller i 24 timmar):\n${link}\n\nKod: ${token}\n\nOm det inte var du som skapade kontot kan du bortse från det här mejlet.`,
  },
  fi: {
    subject: 'Vahvista sähköpostiosoitteesi',
    text: (name, link, token) =>
      `Hei ${name},\n\nVahvista sähköpostiosoitteesi avaamalla linkki (voimassa 24 tuntia):\n${link}\n\nKoodi: ${token}\n\nJos et luonut tiliä, jätä viesti huomiotta.`,
  },
  el: {
    subject: 'Επιβεβαιώστε το email σας',
    text: (name, link, token) =>
      `Γεια σας, ${name},\n\nΕπιβεβαιώστε το email σας ανοίγοντας τον σύνδεσμο (ισχύει για 24 ώρες):\n${link}\n\nΚωδικός: ${token}\n\nΑν δεν δημιουργήσατε εσείς λογαριασμό, αγνοήστε αυτό το μήνυμα.`,
  },
  hu: {
    subject: 'Erősítse meg az e-mail-címét',
    text: (name, link, token) =>
      `Kedves ${name}!\n\nErősítse meg az e-mail-címét ezen a linken (24 óráig érvényes):\n${link}\n\nKód: ${token}\n\nHa nem Ön hozott létre fiókot, hagyja figyelmen kívül ezt az üzenetet.`,
  },
};

const resetPassword: Record<Locale, Template> = {
  pl: {
    subject: 'Reset hasła',
    text: (name, link, token) =>
      `Cześć ${name},\n\nAby ustawić nowe hasło, otwórz link (ważny 1 godzinę):\n${link}\n\nKod: ${token}\n\nJeśli to nie Ty prosiłeś o reset, zignoruj tę wiadomość — Twoje hasło się nie zmieni.`,
  },
  uk: {
    subject: 'Скидання пароля',
    text: (name, link, token) =>
      `Вітаємо, ${name}!\n\nЩоб встановити новий пароль, відкрийте посилання (дійсне 1 годину):\n${link}\n\nКод: ${token}\n\nЯкщо ви не просили скинути пароль, проігноруйте лист — пароль не зміниться.`,
  },
  ru: {
    subject: 'Сброс пароля',
    text: (name, link, token) =>
      `Здравствуйте, ${name}!\n\nЧтобы задать новый пароль, откройте ссылку (действует 1 час):\n${link}\n\nКод: ${token}\n\nЕсли вы не запрашивали сброс, проигнорируйте письмо — пароль не изменится.`,
  },
  en: {
    subject: 'Reset your password',
    text: (name, link, token) =>
      `Hi ${name},\n\nTo set a new password, open this link (valid for 1 hour):\n${link}\n\nCode: ${token}\n\nIf you did not request a reset, ignore this email — your password stays the same.`,
  },
  tr: {
    subject: 'Şifre sıfırlama',
    text: (name, link, token) =>
      `Merhaba ${name},\n\nYeni bir şifre belirlemek için bağlantıyı açın (1 saat geçerli):\n${link}\n\nKod: ${token}\n\nSıfırlama istemediyseniz bu e-postayı dikkate almayın — şifreniz değişmez.`,
  },
  sq: {
    subject: 'Rivendosja e fjalëkalimit',
    text: (name, link, token) =>
      `Përshëndetje ${name},\n\nPër të vendosur një fjalëkalim të ri, hapni lidhjen (e vlefshme 1 orë):\n${link}\n\nKodi: ${token}\n\nNëse nuk e keni kërkuar rivendosjen, injorojeni këtë email — fjalëkalimi juaj nuk ndryshon.`,
  },
  lt: {
    subject: 'Slaptažodžio keitimas',
    text: (name, link, token) =>
      `Sveiki, ${name}!\n\nNorėdami nustatyti naują slaptažodį, atidarykite nuorodą (galioja 1 valandą):\n${link}\n\nKodas: ${token}\n\nJei slaptažodžio keisti neprašėte, nekreipkite dėmesio į šį laišką — slaptažodis nepasikeis.`,
  },
  de: {
    subject: 'Passwort zurücksetzen',
    text: (name, link, token) =>
      `Guten Tag ${name},\n\num ein neues Passwort festzulegen, öffnen Sie diesen Link (1 Stunde gültig):\n${link}\n\nCode: ${token}\n\nFalls Sie das nicht angefordert haben, ignorieren Sie diese E-Mail – Ihr Passwort bleibt unverändert.`,
  },
  fr: {
    subject: 'Réinitialisation du mot de passe',
    text: (name, link, token) =>
      `Bonjour ${name},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien (valable 1 heure)\u00a0:\n${link}\n\nCode\u00a0: ${token}\n\nSi vous n’avez rien demandé, ignorez cet e-mail — votre mot de passe ne change pas.`,
  },
  es: {
    subject: 'Restablecer la contraseña',
    text: (name, link, token) =>
      `Hola, ${name}:\n\nPara elegir una contraseña nueva, abra este enlace (válido durante 1 hora):\n${link}\n\nCódigo: ${token}\n\nSi no lo ha solicitado, ignore este correo: su contraseña no cambiará.`,
  },
  it: {
    subject: 'Reimpostazione della password',
    text: (name, link, token) =>
      `Buongiorno ${name},\n\nper scegliere una nuova password apra questo link (valido 1 ora):\n${link}\n\nCodice: ${token}\n\nSe non l’ha richiesto Lei, ignori questa e-mail: la password resta invariata.`,
  },
  pt: {
    subject: 'Repor a palavra-passe',
    text: (name, link, token) =>
      `Olá, ${name}!\n\nPara definir uma nova palavra-passe, abra esta ligação (válida durante 1 hora):\n${link}\n\nCódigo: ${token}\n\nSe não fez este pedido, ignore este e-mail — a sua palavra-passe não será alterada.`,
  },
  lv: {
    subject: 'Paroles atjaunošana',
    text: (name, link, token) =>
      `Labdien, ${name}!\n\nLai iestatītu jaunu paroli, atveriet šo saiti (derīga 1 stundu):\n${link}\n\nKods: ${token}\n\nJa Jūs to nepieprasījāt, neņemiet vērā šo ziņu – Jūsu parole nemainīsies.`,
  },
  et: {
    subject: 'Parooli lähtestamine',
    text: (name, link, token) =>
      `Tere, ${name}!\n\nUue parooli määramiseks avage link (kehtib 1 tund):\n${link}\n\nKood: ${token}\n\nKui teie seda ei küsinud, jätke see kiri tähelepanuta – teie parool ei muutu.`,
  },
  cs: {
    subject: 'Obnovení hesla',
    text: (name, link, token) =>
      `Dobrý den, ${name},\n\nnové heslo nastavíte po otevření odkazu (platí 1 hodinu):\n${link}\n\nKód: ${token}\n\nPokud jste o obnovení nežádali, zprávu ignorujte — vaše heslo se nezmění.`,
  },
  sk: {
    subject: 'Obnovenie hesla',
    text: (name, link, token) =>
      `Dobrý deň, ${name},\n\nak chcete nastaviť nové heslo, otvorte odkaz (platí 1 hodinu):\n${link}\n\nKód: ${token}\n\nAk ste o obnovenie nežiadali, túto správu ignorujte – vaše heslo sa nezmení.`,
  },
  nl: {
    subject: 'Wachtwoord opnieuw instellen',
    text: (name, link, token) =>
      `Hallo ${name},\n\nOpen deze link om een nieuw wachtwoord in te stellen (1 uur geldig):\n${link}\n\nCode: ${token}\n\nHeb je dit niet aangevraagd? Dan kun je deze e-mail negeren. Je wachtwoord blijft hetzelfde.`,
  },
  ro: {
    subject: 'Resetarea parolei',
    text: (name, link, token) =>
      `Bună ziua, ${name},\n\nPentru a seta o parolă nouă, deschideți acest link (valabil 1 oră):\n${link}\n\nCod: ${token}\n\nDacă nu ați cerut resetarea, ignorați acest mesaj — parola rămâne neschimbată.`,
  },
  bg: {
    subject: 'Нова парола',
    text: (name, link, token) =>
      `Здравейте, ${name}!\n\nЗа да зададете нова парола, отворете този линк (валиден 1 час):\n${link}\n\nКод: ${token}\n\nАко не сте поискали това, не обръщайте внимание на съобщението — паролата Ви няма да се промени.`,
  },
  hr: {
    subject: 'Nova lozinka',
    text: (name, link, token) =>
      `Pozdrav, ${name}!\n\nDa postavite novu lozinku, otvorite poveznicu (vrijedi 1 sat):\n${link}\n\nKod: ${token}\n\nAko to niste vi zatražili, zanemarite ovu poruku — vaša se lozinka neće promijeniti.`,
  },
  sl: {
    subject: 'Ponastavitev gesla',
    text: (name, link, token) =>
      `Pozdravljeni, ${name},\n\nza novo geslo odprite to povezavo (velja 1 uro):\n${link}\n\nKoda: ${token}\n\nČe ponastavitve niste zahtevali vi, prezrite to sporočilo — vaše geslo ostane nespremenjeno.`,
  },
  da: {
    subject: 'Nulstil din adgangskode',
    text: (name, link, token) =>
      `Hej ${name}\n\nÅbn dette link for at vælge en ny adgangskode (gælder i 1 time):\n${link}\n\nKode: ${token}\n\nHvis du ikke har bedt om det, kan du se bort fra denne mail – din adgangskode ændres ikke.`,
  },
  sv: {
    subject: 'Återställ lösenordet',
    text: (name, link, token) =>
      `Hej ${name}!\n\nÖppna länken för att välja ett nytt lösenord (gäller i 1 timme):\n${link}\n\nKod: ${token}\n\nOm det inte var du som bad om detta kan du bortse från det här mejlet – ditt lösenord ändras inte.`,
  },
  fi: {
    subject: 'Salasanan palautus',
    text: (name, link, token) =>
      `Hei ${name},\n\nAseta uusi salasana avaamalla linkki (voimassa 1 tunnin):\n${link}\n\nKoodi: ${token}\n\nJos et pyytänyt palautusta, jätä viesti huomiotta – salasanasi ei muutu.`,
  },
  el: {
    subject: 'Επαναφορά κωδικού πρόσβασης',
    text: (name, link, token) =>
      `Γεια σας, ${name},\n\nΓια να ορίσετε νέο κωδικό πρόσβασης, ανοίξτε τον σύνδεσμο (ισχύει για 1 ώρα):\n${link}\n\nΚωδικός: ${token}\n\nΑν δεν το ζητήσατε εσείς, αγνοήστε αυτό το μήνυμα — ο κωδικός πρόσβασής σας δεν θα αλλάξει.`,
  },
  hu: {
    subject: 'Jelszó visszaállítása',
    text: (name, link, token) =>
      `Kedves ${name}!\n\nÚj jelszót ezen a linken állíthat be (1 óráig érvényes):\n${link}\n\nKód: ${token}\n\nHa nem Ön kérte, hagyja figyelmen kívül ezt az üzenetet – a jelszava nem változik.`,
  },
};

export const templates = { verifyEmail, resetPassword };
