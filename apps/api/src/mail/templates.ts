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
      `Olá, ${name}!\n\nConfirme o seu e-mail abrindo este link (válido durante 24 horas):\n${link}\n\nCódigo: ${token}\n\nSe não criou uma conta, ignore este e-mail.`,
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
      `Guten Tag ${name},\n\num ein neues Passwort festzulegen, öffnen Sie diesen Link (1 Stunde gültig):\n${link}\n\nCode: ${token}\n\nFalls Sie das nicht angefordert haben, ignorieren Sie diese E-Mail — Ihr Passwort bleibt unverändert.`,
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
      `Olá, ${name}!\n\nPara definir uma nova palavra-passe, abra este link (válido durante 1 hora):\n${link}\n\nCódigo: ${token}\n\nSe não fez este pedido, ignore este e-mail — a sua palavra-passe não será alterada.`,
  },
};

export const templates = { verifyEmail, resetPassword };
