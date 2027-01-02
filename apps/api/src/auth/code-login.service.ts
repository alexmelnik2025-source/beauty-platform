import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, DeliveryTimeout } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { generateToken, hashToken } from '../common/crypto';
import type { ClientLoginCode, Locale, StaffLoginCode, User } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { InvitationsService } from '../organizations/invitations.service';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import type { LoginCodeSentResponse } from './auth.responses';
import type { RequestLoginCodeInput, VerifyLoginCodeInput } from './auth.schemas';
import { AuthService, type IssuedTokens } from './auth.service';
import { PasswordService } from './password.service';

const MINUTE_MS = 60_000;
export const LOGIN_CODE_MINUTES = 10;
export const MAX_LOGIN_CODE_ATTEMPTS = 5;

const SMS_TEXT: Record<Locale, (code: string) => string> = {
  pl: (code) => `Kod logowania do aplikacji salonu: ${code}. Ważny ${LOGIN_CODE_MINUTES} min.`,
  uk: (code) => `Код входу до застосунку салону: ${code}. Дійсний ${LOGIN_CODE_MINUTES} хв.`,
  ru: (code) => `Код входа в приложение салона: ${code}. Действует ${LOGIN_CODE_MINUTES} мин.`,
  en: (code) => `Salon app sign-in code: ${code}. Valid for ${LOGIN_CODE_MINUTES} min.`,
  tr: (code) => `Salon uygulaması giriş kodu: ${code}. ${LOGIN_CODE_MINUTES} dk geçerli.`,
  sq: (code) =>
    `Kodi i hyrjes në aplikacionin e sallonit: ${code}. I vlefshëm ${LOGIN_CODE_MINUTES} min.`,
  lt: (code) =>
    `Prisijungimo prie salono programėlės kodas: ${code}. Galioja ${LOGIN_CODE_MINUTES} min.`,
  de: (code) => `Anmeldecode für die Salon-App: ${code}. ${LOGIN_CODE_MINUTES} Min. gültig.`,
  fr: (code) => `Code de connexion à l'app du salon : ${code}. Valable ${LOGIN_CODE_MINUTES} min.`,
  es: (code) => `Código de acceso a la app del salón: ${code}. Válido ${LOGIN_CODE_MINUTES} min.`,
  it: (code) => `Codice di accesso all'app del salone: ${code}. Valido ${LOGIN_CODE_MINUTES} min.`,
  pt: (code) => `Código de acesso à aplicação do salão: ${code}. Válido ${LOGIN_CODE_MINUTES} min.`,
  lv: (code) => `Salona lietotnes pieslēgšanās kods: ${code}. Derīgs ${LOGIN_CODE_MINUTES} min.`,
  et: (code) => `Salongi rakenduse sisselogimiskood: ${code}. Kehtib ${LOGIN_CODE_MINUTES} min.`,
  cs: (code) => `Přihlašovací kód do aplikace salonu: ${code}. Platí ${LOGIN_CODE_MINUTES} min.`,
  sk: (code) => `Prihlasovací kód do aplikácie salónu: ${code}. Platí ${LOGIN_CODE_MINUTES} min.`,
  nl: (code) => `Inlogcode voor de salon-app: ${code}. ${LOGIN_CODE_MINUTES} min. geldig.`,
  ro: (code) =>
    `Cod de conectare la aplicația salonului: ${code}. Valabil ${LOGIN_CODE_MINUTES} min.`,
  bg: (code) => `Код за вход в приложението на салона: ${code}. Валиден ${LOGIN_CODE_MINUTES} мин.`,
  hr: (code) => `Kod za prijavu u aplikaciju salona: ${code}. Vrijedi ${LOGIN_CODE_MINUTES} min.`,
  sl: (code) => `Koda za prijavo v aplikacijo salona: ${code}. Velja ${LOGIN_CODE_MINUTES} min.`,
  da: (code) => `Kode til login i salonappen: ${code}. Gælder i ${LOGIN_CODE_MINUTES} min.`,
  sv: (code) => `Inloggningskod till salongsappen: ${code}. Gäller i ${LOGIN_CODE_MINUTES} min.`,
  fi: (code) => `Salonkisovelluksen kirjautumiskoodi: ${code}. Voimassa ${LOGIN_CODE_MINUTES} min.`,
  el: (code) =>
    `Κωδικός σύνδεσης στην εφαρμογή του σαλονιού: ${code}. Ισχύει για ${LOGIN_CODE_MINUTES} λεπ.`,
  hu: (code) =>
    `Bejelentkezési kód a szalonalkalmazáshoz: ${code}. ${LOGIN_CODE_MINUTES} percig érvényes.`,
};

const WORDS: Record<Locale, { subject: string; text: (code: string) => string }> = {
  pl: {
    subject: 'Kod logowania do aplikacji salonu',
    text: (code) =>
      `Kod: ${code}\n\nWpisz go w aplikacji, aby się zalogować. Kod jest ważny ${LOGIN_CODE_MINUTES} minut.\n\nJeśli to nie Ty, zignoruj tę wiadomość.`,
  },
  uk: {
    subject: 'Код входу до застосунку салону',
    text: (code) =>
      `Код: ${code}\n\nВведіть його в застосунку, щоб увійти. Код дійсний ${LOGIN_CODE_MINUTES} хвилин.\n\nЯкщо це були не ви, проігноруйте цей лист.`,
  },
  ru: {
    subject: 'Код входа в приложение салона',
    text: (code) =>
      `Код: ${code}\n\nВведите его в приложении, чтобы войти. Код действует ${LOGIN_CODE_MINUTES} минут.\n\nЕсли это были не вы, проигнорируйте это письмо.`,
  },
  en: {
    subject: 'Sign-in code for the salon app',
    text: (code) =>
      `Code: ${code}\n\nEnter it in the app to sign in. The code is valid for ${LOGIN_CODE_MINUTES} minutes.\n\nIf this was not you, ignore this email.`,
  },
  tr: {
    subject: 'Salon uygulaması giriş kodu',
    text: (code) =>
      `Kod: ${code}\n\nGiriş yapmak için bu kodu uygulamaya girin. Kod ${LOGIN_CODE_MINUTES} dakika geçerlidir.\n\nBu siz değilseniz, bu e-postayı dikkate almayın.`,
  },
  sq: {
    subject: 'Kodi i hyrjes në aplikacionin e sallonit',
    text: (code) =>
      `Kodi: ${code}\n\nShkruajeni në aplikacion për t'u identifikuar. Kodi është i vlefshëm ${LOGIN_CODE_MINUTES} minuta.\n\nNëse nuk ishit ju, injorojeni këtë email.`,
  },
  lt: {
    subject: 'Prisijungimo prie salono programėlės kodas',
    text: (code) =>
      `Kodas: ${code}\n\nĮveskite jį programėlėje, kad prisijungtumėte. Kodas galioja ${LOGIN_CODE_MINUTES} minučių.\n\nJei tai ne Jūs, nekreipkite dėmesio į šį laišką.`,
  },
  de: {
    subject: 'Anmeldecode für die Salon-App',
    text: (code) =>
      `Code: ${code}\n\nGeben Sie ihn in der App ein, um sich anzumelden. Der Code ist ${LOGIN_CODE_MINUTES} Minuten gültig.\n\nFalls Sie das nicht waren, ignorieren Sie diese E-Mail.`,
  },
  fr: {
    subject: 'Code de connexion à l’application du salon',
    text: (code) =>
      `Code\u00a0: ${code}\n\nSaisissez-le dans l’application pour vous connecter. Le code est valable ${LOGIN_CODE_MINUTES} minutes.\n\nSi ce n’était pas vous, ignorez cet e-mail.`,
  },
  es: {
    subject: 'Código de acceso a la aplicación del salón',
    text: (code) =>
      `Código: ${code}\n\nIntrodúzcalo en la aplicación para iniciar sesión. El código es válido durante ${LOGIN_CODE_MINUTES} minutos.\n\nSi no ha sido usted, ignore este correo.`,
  },
  it: {
    subject: 'Codice di accesso all’app del salone',
    text: (code) =>
      `Codice: ${code}\n\nLo inserisca nell’app per accedere. Il codice è valido per ${LOGIN_CODE_MINUTES} minuti.\n\nSe non è stato Lei a richiederlo, ignori questa e-mail.`,
  },
  pt: {
    subject: 'Código de acesso à aplicação do salão',
    text: (code) =>
      `Código: ${code}\n\nIntroduza-o na aplicação para iniciar sessão. O código é válido durante ${LOGIN_CODE_MINUTES} minutos.\n\nSe não foi o próprio a pedi-lo, ignore este e-mail.`,
  },
  lv: {
    subject: 'Salona lietotnes pieslēgšanās kods',
    text: (code) =>
      `Kods: ${code}\n\nIevadiet to lietotnē, lai pieslēgtos. Kods ir derīgs ${LOGIN_CODE_MINUTES} minūtes.\n\nJa tas nebijāt Jūs, neņemiet vērā šo ziņu.`,
  },
  et: {
    subject: 'Salongi rakenduse sisselogimiskood',
    text: (code) =>
      `Kood: ${code}\n\nSisselogimiseks sisestage see rakenduses. Kood kehtib ${LOGIN_CODE_MINUTES} minutit.\n\nKui see polnud teie, jätke see kiri tähelepanuta.`,
  },
  cs: {
    subject: 'Přihlašovací kód do aplikace salonu',
    text: (code) =>
      `Kód: ${code}\n\nZadejte ho v aplikaci a přihlaste se. Kód platí ${LOGIN_CODE_MINUTES} minut.\n\nPokud to nejste vy, zprávu ignorujte.`,
  },
  sk: {
    subject: 'Prihlasovací kód do aplikácie salónu',
    text: (code) =>
      `Kód: ${code}\n\nZadajte ho v aplikácii a prihlásite sa. Kód platí ${LOGIN_CODE_MINUTES} minút.\n\nAk ste o kód nežiadali, túto správu ignorujte.`,
  },
  nl: {
    subject: 'Inlogcode voor de salon-app',
    text: (code) =>
      `Code: ${code}\n\nVul deze code in de app in om in te loggen. De code is ${LOGIN_CODE_MINUTES} minuten geldig.\n\nWas jij dit niet? Dan kun je deze e-mail negeren.`,
  },
  ro: {
    subject: 'Cod de conectare la aplicația salonului',
    text: (code) =>
      `Cod: ${code}\n\nIntroduceți-l în aplicație pentru a vă conecta. Codul este valabil ${LOGIN_CODE_MINUTES} min.\n\nDacă nu ați fost dvs., ignorați acest mesaj.`,
  },
  bg: {
    subject: 'Код за вход в приложението на салона',
    text: (code) =>
      `Код: ${code}\n\nВъведете го в приложението, за да влезете. Кодът е валиден ${LOGIN_CODE_MINUTES} минути.\n\nАко не сте Вие, не обръщайте внимание на това съобщение.`,
  },
  hr: {
    subject: 'Kod za prijavu u aplikaciju salona',
    text: (code) =>
      `Kod: ${code}\n\nUnesite ga u aplikaciju da se prijavite. Kod vrijedi ${LOGIN_CODE_MINUTES} min.\n\nAko to niste bili vi, zanemarite ovu poruku.`,
  },
  sl: {
    subject: 'Koda za prijavo v aplikacijo salona',
    text: (code) =>
      `Koda: ${code}\n\nVnesite jo v aplikacijo, da se prijavite. Koda velja ${LOGIN_CODE_MINUTES} min.\n\nČe to niste bili vi, prezrite to sporočilo.`,
  },
  da: {
    subject: 'Kode til login i salonappen',
    text: (code) =>
      `Kode: ${code}\n\nIndtast den i appen for at logge ind. Koden gælder i ${LOGIN_CODE_MINUTES} minutter.\n\nHvis det ikke var dig, kan du se bort fra denne mail.`,
  },
  sv: {
    subject: 'Inloggningskod till salongsappen',
    text: (code) =>
      `Kod: ${code}\n\nAnge den i appen för att logga in. Koden gäller i ${LOGIN_CODE_MINUTES} minuter.\n\nOm det inte var du kan du bortse från det här mejlet.`,
  },
  fi: {
    subject: 'Salonkisovelluksen kirjautumiskoodi',
    text: (code) =>
      `Koodi: ${code}\n\nKirjaudu antamalla se sovelluksessa. Koodi on voimassa ${LOGIN_CODE_MINUTES} minuuttia.\n\nJos tämä et ollut sinä, jätä viesti huomiotta.`,
  },
  el: {
    subject: 'Κωδικός σύνδεσης στην εφαρμογή του σαλονιού',
    text: (code) =>
      `Κωδικός: ${code}\n\nΓράψτε τον στην εφαρμογή για να συνδεθείτε. Ο κωδικός ισχύει για ${LOGIN_CODE_MINUTES} λεπτά.\n\nΑν δεν ήσασταν εσείς, αγνοήστε αυτό το μήνυμα.`,
  },
  hu: {
    subject: 'Bejelentkezési kód a szalonalkalmazáshoz',
    text: (code) =>
      `Kód: ${code}\n\nÍrja be az alkalmazásba a bejelentkezéshez. A kód ${LOGIN_CODE_MINUTES} percig érvényes.\n\nHa nem Ön kérte, hagyja figyelmen kívül ezt az üzenetet.`,
  },
};

const notSent = (): AppException =>
  new AppException(HttpStatus.BAD_REQUEST, 'CODE_NOT_SENT', 'Request a code first');

// Staff and client sign-in share the same attempt limit and error responses.
function unavailable(code: ClientLoginCode | null): AppException | null {
  if (!code) return notSent();
  if (code.expiresAt.getTime() <= Date.now()) {
    return new AppException(HttpStatus.GONE, 'CODE_EXPIRED', 'The code has expired');
  }
  if (code.attempts >= MAX_LOGIN_CODE_ATTEMPTS) {
    return new AppException(
      HttpStatus.TOO_MANY_REQUESTS,
      'TOO_MANY_ATTEMPTS',
      'Too many wrong codes. Request a new one',
    );
  }
  return null;
}

export function loginCodeAttempt(stored: ClientLoginCode | null) {
  if (!stored) throw notSent();
  const error = unavailable(stored);
  if (error) throw error;

  // A resend replaces the code in the same row. Both writes must still match
  // the original code and check the limit atomically, even for a correct code.
  const issuance = { id: stored.id, codeHash: stored.codeHash, createdAt: stored.createdAt };
  return {
    issuance,
    active: () => ({
      ...issuance,
      attempts: { lt: MAX_LOGIN_CODE_ATTEMPTS },
      expiresAt: { gt: new Date() },
    }),
    conflict: (current: ClientLoginCode | null) => unavailable(current) ?? notSent(),
    wrong: (attempts: number) =>
      new AppException(HttpStatus.BAD_REQUEST, 'INVALID_CODE', 'Wrong code', [
        { path: 'code', message: `${MAX_LOGIN_CODE_ATTEMPTS - attempts} attempts left` },
      ]),
  };
}

/**
 * Passwordless sign-in for salon accounts (business app and web cabinet): a 6-digit code by
 * email, or by phone number (SMS when a gateway is connected; until then the code goes to the
 * email of the account or invitation that has this number). Works for existing accounts and for people the owner (or a manager) invited: the
 * account is created on first sign-in and every pending invitation is accepted, so the person
 * lands straight in their salon with the invited role. Nobody can create a team role this way
 * on their own: without an account or an invitation no code is sent.
 */
@Injectable()
export class CodeLoginService {
  private readonly pendingSms = new Map<string, Promise<LoginCodeSentResponse>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly invitations: InvitationsService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Same outcome for every address or number, so it cannot be used to find out who has an
   * account: the channel depends only on whether an SMS gateway is connected.
   */
  async requestCode(input: RequestLoginCodeInput): Promise<LoginCodeSentResponse> {
    const { phone } = input;
    if (!phone || !this.sms.loginAvailable) return this.issueCode(input, false);

    // Share only overlapping requests, so a deliberate resend still works immediately.
    const pending = this.pendingSms.get(phone);
    if (pending) return pending;
    const delivery = this.issueCode(input, true);
    this.pendingSms.set(phone, delivery);
    try {
      return await delivery;
    } finally {
      this.pendingSms.delete(phone);
    }
  }

  private async issueCode(
    input: RequestLoginCodeInput,
    smsPossible: boolean,
  ): Promise<LoginCodeSentResponse> {
    const expiresAt = new Date(Date.now() + LOGIN_CODE_MINUTES * MINUTE_MS);
    const answer: LoginCodeSentResponse = {
      codeExpiresAt: expiresAt.toISOString(),
      channel: smsPossible ? 'sms' : 'email',
    };
    const target = await this.resolve(input);
    if (!target) return answer;
    const { email, user } = target;
    // An existing account reached only through an invitation's number gets the code by email.
    const bySms = smsPossible && target.smsAllowed;
    const phone = input.phone ?? null;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = this.codeHash(email, code);
    const locale = user?.locale ?? input.locale;
    const replaced = await this.prisma.$transaction(async (tx) => {
      // What this code replaces, locked so that a wrong guess counted right now is not lost.
      const owners = { OR: [{ email }, ...(phone ? [{ phone }] : [])] };
      await tx.$queryRaw`
        SELECT id FROM staff_login_code WHERE email = ${email} OR phone = ${phone}
        ORDER BY id FOR UPDATE`;
      const before = await tx.staffLoginCode.findMany({ where: owners });
      // A number points at one pending code; a new code replaces the previous one.
      if (phone) await tx.staffLoginCode.deleteMany({ where: { phone, email: { not: email } } });
      await tx.staffLoginCode.upsert({
        where: { email },
        create: { email, phone, bySms, codeHash, expiresAt },
        update: { phone, bySms, codeHash, expiresAt, attempts: 0, createdAt: new Date() },
      });
      return before;
    });
    // Sent after the commit: a slow provider must not hold the rows and a connection.
    try {
      if (bySms && phone) {
        await this.sms.sendLoginCode(phone, SMS_TEXT[locale](code));
      } else {
        const words = WORDS[locale];
        await this.mail.sendCode({
          to: email,
          subject: words.subject,
          text: words.text(code),
          lang: locale,
        });
      }
    } catch (error) {
      // A refused code must not replace a usable one or reset its attempts. After a timeout the
      // letter may still come: its code stays the only valid one.
      if (!(error instanceof DeliveryTimeout)) {
        await this.takeBack(email, codeHash, replaced).catch(() => undefined);
      }
      // An error here would tell which e-mail addresses are known: an unknown one is answered too.
      if (!(error instanceof AppException && error.code === 'EMAIL_UNAVAILABLE')) throw error;
    }
    return answer;
  }

  /** Nothing changes when a newer code replaced the undelivered one meanwhile. */
  private async takeBack(
    email: string,
    codeHash: string,
    replaced: StaffLoginCode[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffLoginCode.deleteMany({ where: { email, codeHash } });
      if (count === 1 && replaced.length > 0) {
        await tx.staffLoginCode.createMany({ data: replaced, skipDuplicates: true });
      }
    });
  }

  /**
   * Who the code is for: the account with this email or phone, or the invited address.
   * By phone: an account with that number first, then the newest pending invitation with it.
   * `smsAllowed` is false when the number comes only from an invitation and the invited address
   * already has an account: the account's owner never proved that number, so the code must go to
   * their email — otherwise any salon owner could invite an existing address with their own
   * number and sign in as that person.
   */
  private async resolve(
    input: RequestLoginCodeInput,
  ): Promise<{ email: string; user: User | null; smsAllowed: boolean } | null> {
    if (input.email) {
      const user = await this.prisma.user.findUnique({ where: { email: input.email } });
      if (user || (await this.invitations.hasPending(input.email))) {
        return { email: input.email, user, smsAllowed: false };
      }
      return null;
    }
    if (!input.phone) return null;
    const user = await this.prisma.user.findUnique({ where: { phone: input.phone } });
    if (user) return { email: user.email, user, smsAllowed: true };
    const invited = await this.invitations.pendingEmailForPhone(input.phone);
    if (!invited) return null;
    // The invited address may already have an account (invited to a second salon).
    const existing = await this.prisma.user.findUnique({ where: { email: invited } });
    return { email: invited, user: existing, smsAllowed: existing === null };
  }

  async verifyCode(input: VerifyLoginCodeInput, userAgent?: string): Promise<IssuedTokens> {
    const stored = input.phone
      ? await this.prisma.staffLoginCode.findUnique({ where: { phone: input.phone } })
      : await this.prisma.staffLoginCode.findUnique({ where: { email: input.email! } });
    // A code requested by phone is entered with the phone (and the other way round).
    if (!stored || (input.email && stored.phone)) throw notSent();
    const email = stored.email;
    const attempt = loginCodeAttempt(stored);
    if (attempt.issuance.codeHash !== this.codeHash(email, input.code)) {
      const [updated] = await this.prisma.staffLoginCode.updateManyAndReturn({
        where: attempt.active(),
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });
      if (!updated) {
        throw attempt.conflict(
          await this.prisma.staffLoginCode.findUnique({ where: attempt.issuance }),
        );
      }
      throw attempt.wrong(updated.attempts);
    }

    // Accounts created by a code get a random password nobody knows; "forgot password" sets one.
    const unusablePassword = await this.passwords.hash(generateToken());
    const staffName = await this.invitations.invitedStaffName(email);
    // An SMS code proves the phone; an emailed code proves the address.
    const provenPhone = stored.bySms ? (stored.phone ?? undefined) : undefined;
    const { user, created, joined } = await this.prisma.$transaction(async (tx) => {
      // The code is single use, even when two requests race with it.
      const used = await tx.staffLoginCode.deleteMany({ where: attempt.active() });
      if (used.count !== 1) {
        throw attempt.conflict(await tx.staffLoginCode.findUnique({ where: attempt.issuance }));
      }
      const now = new Date();
      let account: User | null = await tx.user.findUnique({ where: { email } });
      let isNew = false;
      if (!account) {
        account = await tx.user.create({
          data: {
            email,
            passwordHash: unusablePassword,
            name: input.name ?? staffName ?? email.split('@')[0]!,
            locale: input.locale,
            emailVerifiedAt: stored.bySms ? null : now,
          },
        });
        isNew = true;
      } else if (!account.emailVerifiedAt && !stored.bySms) {
        // The code proves the address, but not who registered it earlier: a password chosen by a
        // stranger never worked and must not start working now. "Forgot password" sets a new one.
        account = await tx.user.update({
          where: { id: account.id },
          data: { emailVerifiedAt: now, passwordHash: unusablePassword },
        });
      }
      const teams = await this.invitations.acceptPendingForEmail(
        tx,
        account.id,
        email,
        provenPhone,
        isNew,
      );
      if (isNew && teams.length === 0) {
        // The invitation was cancelled after the code was sent: no account without one.
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'NO_INVITATION',
          'There is no account or valid invitation for this email or phone',
        );
      }
      return { user: account, created: isNew, joined: teams };
    });
    if (created) {
      await this.audit.record({
        actorUserId: user.id,
        action: 'user.registered_by_code',
        entityType: 'user',
        entityId: user.id,
        metadata: { organizations: joined.map((j) => j.organizationId) },
      });
    }
    return this.auth.issueSession(user, {
      clientType: input.clientType,
      deviceName: input.deviceName,
      userAgent,
    });
  }

  private codeHash(email: string, code: string): string {
    return hashToken(`staff:${email}:${code}`);
  }
}
