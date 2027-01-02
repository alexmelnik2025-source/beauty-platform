import { lockStaffProfile, staffAlreadyLinked } from './staff-link';
import { languagesSchema } from './organizations.schemas';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { LOCALES, phoneSchema } from '../auth/auth.schemas';
import { lockStaff } from '../booking/appointment-writer';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { generateToken, hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Invitation, Locale, Prisma } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  InvitationAcceptedResponse,
  InvitationPreviewResponse,
  InvitationResponse,
} from './team.responses';

const DAY_MS = 86_400_000;
const INVITATION_DAYS = 7;

export const createInvitationSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    /** Optional: the person can then also sign in to the business app by this number. */
    phone: phoneSchema.optional(),
    role: z.enum(['manager', 'staff']),
    locationIds: z.array(z.uuid()).min(1).max(50),
    /** Staff only: the calendar profile the new account takes over. */
    staffMemberId: z.uuid().optional(),
    /** Task 81: languages of the staff profile (with staffMemberId), set right away. */
    languages: languagesSchema.optional(),
    /** Staff only: the permissions category. */
    staffCategoryId: z.uuid().optional(),
    /** Language of the invitation email. */
    locale: z.enum(LOCALES).default('pl'),
  })
  .refine((v) => v.languages === undefined || v.staffMemberId !== undefined, {
    message: 'languages are set on the staff profile: send staffMemberId',
    path: ['languages'],
  })
  .refine((v) => v.role === 'staff' || (!v.staffMemberId && !v.staffCategoryId), {
    message: 'staffMemberId and staffCategoryId are for staff invitations',
    path: ['role'],
  });
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export type {
  InvitationAcceptedResponse,
  InvitationPreviewResponse,
  InvitationResponse,
} from './team.responses';

/**
 * The invitation email. Nobody creates an account or a password: the person opens the link (or
 * the salon app) and signs in with a one-time code sent to this address — or to the phone number
 * the owner entered.
 */
const TEXTS: Record<
  Locale,
  { subject: string; text: (org: string, link: string, phone: string | null) => string }
> = {
  pl: {
    subject: 'Zaproszenie do zespołu',
    text: (org, link, phone) =>
      `${org} zaprasza Cię do swojego zespołu.\n\nAby dołączyć, otwórz link (ważny 7 dni) i zaloguj się kodem, który wyślemy na ten adres e-mail. Nie potrzebujesz hasła ani zakładania konta:\n${link}\n\nMożesz też zalogować się w aplikacji salonu tym adresem e-mail${phone ? ` lub numerem ${phone}` : ''}.\n\nJeśli nie spodziewasz się zaproszenia, zignoruj tę wiadomość.`,
  },
  uk: {
    subject: 'Запрошення до команди',
    text: (org, link, phone) =>
      `${org} запрошує вас до своєї команди.\n\nЩоб приєднатися, відкрийте посилання (дійсне 7 днів) і увійдіть за кодом, який ми надішлемо на цю адресу. Пароль і реєстрація не потрібні:\n${link}\n\nТакож можна увійти в застосунок салону з цією адресою${phone ? ` або номером ${phone}` : ''}.\n\nЯкщо ви не очікували запрошення, проігноруйте цей лист.`,
  },
  ru: {
    subject: 'Приглашение в команду',
    text: (org, link, phone) =>
      `${org} приглашает вас в свою команду.\n\nЧтобы присоединиться, откройте ссылку (действует 7 дней) и войдите по коду, который мы пришлём на этот адрес. Пароль и регистрация не нужны:\n${link}\n\nТакже можно войти в приложение салона с этим адресом${phone ? ` или номером ${phone}` : ''}.\n\nЕсли вы не ждали приглашения, проигнорируйте это письмо.`,
  },
  en: {
    subject: 'Invitation to the team',
    text: (org, link, phone) =>
      `${org} invites you to join their team.\n\nTo join, open the link (valid for 7 days) and sign in with a code we send to this email address. No password or sign-up needed:\n${link}\n\nYou can also sign in to the salon app with this email address${phone ? ` or the number ${phone}` : ''}.\n\nIf you were not expecting this, ignore this email.`,
  },
  tr: {
    subject: 'Ekibe davet',
    text: (org, link, phone) =>
      `${org} sizi ekibine davet ediyor.\n\nKatılmak için bağlantıyı açın (7 gün geçerli) ve bu e-posta adresine göndereceğimiz kodla giriş yapın. Şifre veya kayıt gerekmez:\n${link}\n\nSalon uygulamasına bu e-posta adresiyle${phone ? ` veya ${phone} numarasıyla` : ''} de giriş yapabilirsiniz.\n\nBu daveti beklemiyorsanız bu e-postayı dikkate almayın.`,
  },
  sq: {
    subject: 'Ftesë për në ekip',
    text: (org, link, phone) =>
      `${org} ju fton të bashkoheni me ekipin.\n\nPër t'u bashkuar, hapni lidhjen (e vlefshme 7 ditë) dhe identifikohuni me kodin që do t'ju dërgojmë në këtë adresë emaili. Nuk nevojitet fjalëkalim as regjistrim:\n${link}\n\nMund të identifikoheni edhe në aplikacionin e sallonit me këtë adresë emaili${phone ? ` ose me numrin ${phone}` : ''}.\n\nNëse nuk e prisnit këtë ftesë, injorojeni këtë email.`,
  },
  lt: {
    subject: 'Kvietimas į komandą',
    text: (org, link, phone) =>
      `${org} kviečia Jus prisijungti prie savo komandos.\n\nNorėdami prisijungti, atidarykite nuorodą (galioja 7 dienas) ir įveskite kodą, kurį atsiųsime šiuo el. pašto adresu. Slaptažodžio ar registracijos nereikia:\n${link}\n\nTaip pat galite prisijungti salono programėlėje šiuo el. pašto adresu${phone ? ` arba numeriu ${phone}` : ''}.\n\nJei kvietimo nelaukėte, nekreipkite dėmesio į šį laišką.`,
  },
  de: {
    subject: 'Einladung ins Team',
    text: (org, link, phone) =>
      `${org} lädt Sie in das Team ein.\n\nUm beizutreten, öffnen Sie den Link (7 Tage gültig) und melden Sie sich mit dem Code an, den wir an diese E-Mail-Adresse senden. Sie brauchen weder ein Passwort noch eine Registrierung:\n${link}\n\nSie können sich auch in der Salon-App mit dieser E-Mail-Adresse${phone ? ` oder der Nummer ${phone}` : ''} anmelden.\n\nFalls Sie keine Einladung erwarten, ignorieren Sie diese E-Mail.`,
  },
  fr: {
    subject: 'Invitation à rejoindre l’équipe',
    text: (org, link, phone) =>
      `${org} vous invite à rejoindre son équipe.\n\nPour la rejoindre, ouvrez le lien (valable 7 jours) et connectez-vous avec le code que nous enverrons à cette adresse e-mail. Ni mot de passe ni inscription\u00a0:\n${link}\n\nVous pouvez aussi vous connecter à l’application du salon avec cette adresse e-mail${phone ? ` ou le numéro ${phone}` : ''}.\n\nSi vous n’attendiez pas cette invitation, ignorez cet e-mail.`,
  },
  es: {
    subject: 'Invitación al equipo',
    text: (org, link, phone) =>
      `${org} le invita a unirse a su equipo.\n\nPara unirse, abra el enlace (válido durante 7 días) e inicie sesión con el código que enviaremos a este correo. No necesita contraseña ni registro:\n${link}\n\nTambién puede iniciar sesión en la aplicación del salón con este correo${phone ? ` o con el número ${phone}` : ''}.\n\nSi no esperaba esta invitación, ignore este correo.`,
  },
  it: {
    subject: 'Invito nel team',
    text: (org, link, phone) =>
      `${org} La invita a entrare nel team.\n\nPer partecipare apra il link (valido 7 giorni) e acceda con il codice che invieremo a questo indirizzo e-mail. Non servono password né registrazione:\n${link}\n\nPuò accedere anche all’app del salone con questo indirizzo e-mail${phone ? ` o con il numero ${phone}` : ''}.\n\nSe non aspettava questo invito, ignori questa e-mail.`,
  },
  pt: {
    subject: 'Convite para a equipa',
    text: (org, link, phone) =>
      `${org} convida-o(a) a juntar-se à equipa.\n\nPara aceitar, abra a ligação (válida durante 7 dias) e inicie sessão com o código que enviaremos para este e-mail. Não precisa de palavra-passe nem de registo:\n${link}\n\nTambém pode iniciar sessão na aplicação do salão com este e-mail${phone ? ` ou com o número ${phone}` : ''}.\n\nSe não esperava este convite, ignore este e-mail.`,
  },
  lv: {
    subject: 'Uzaicinājums pievienoties komandai',
    text: (org, link, phone) =>
      `${org} aicina Jūs savā komandā.\n\nLai pievienotos, atveriet saiti (derīga 7 dienas) un pieslēdzieties ar kodu, ko nosūtīsim uz šo e-pasta adresi. Parole un reģistrācija nav vajadzīga:\n${link}\n\nVarat pieslēgties arī salona lietotnē ar šo e-pasta adresi${phone ? ` vai numuru ${phone}` : ''}.\n\nJa uzaicinājumu negaidījāt, neņemiet vērā šo ziņu.`,
  },
  et: {
    subject: 'Kutse meeskonda',
    text: (org, link, phone) =>
      `${org} kutsub teid oma meeskonda.\n\nLiitumiseks avage link (kehtib 7 päeva) ja logige sisse koodiga, mille saadame sellele e-posti aadressile. Parooli ega registreerimist pole vaja:\n${link}\n\nSalongi rakendusse saate sisse logida ka selle e-posti aadressiga${phone ? ` või numbriga ${phone}` : ''}.\n\nKui te kutset ei oodanud, jätke see kiri tähelepanuta.`,
  },
  cs: {
    subject: 'Pozvánka do týmu',
    text: (org, link, phone) =>
      `${org} vás zve do svého týmu.\n\nPro připojení otevřete odkaz (platí 7 dní) a přihlaste se kódem, který pošleme na tuto e-mailovou adresu. Heslo ani zakládání účtu není potřeba:\n${link}\n\nDo aplikace salonu se můžete přihlásit i touto e-mailovou adresou${phone ? ` nebo číslem ${phone}` : ''}.\n\nPokud pozvánku nečekáte, zprávu ignorujte.`,
  },
  sk: {
    subject: 'Pozvánka do tímu',
    text: (org, link, phone) =>
      `${org} vás pozýva do svojho tímu.\n\nAk sa chcete pridať, otvorte odkaz (platí 7 dní) a prihláste sa kódom, ktorý pošleme na túto e-mailovú adresu. Nepotrebujete heslo ani registráciu:\n${link}\n\nDo aplikácie salónu sa môžete prihlásiť aj touto e-mailovou adresou${phone ? ` alebo číslom ${phone}` : ''}.\n\nAk pozvánku neočakávate, túto správu ignorujte.`,
  },
  nl: {
    subject: 'Uitnodiging voor het team',
    text: (org, link, phone) =>
      `${org} nodigt je uit voor het team.\n\nOpen de link (7 dagen geldig) en log in met de code die we naar dit e-mailadres sturen. Een wachtwoord of registratie is niet nodig:\n${link}\n\nJe kunt ook in de salon-app inloggen met dit e-mailadres${phone ? ` of het nummer ${phone}` : ''}.\n\nVerwacht je geen uitnodiging? Dan kun je deze e-mail negeren.`,
  },
  ro: {
    subject: 'Invitație în echipă',
    text: (org, link, phone) =>
      `${org} vă invită în echipă.\n\nPentru a vă alătura, deschideți linkul (valabil 7 zile) și conectați-vă cu codul pe care îl trimitem la această adresă de e-mail. Nu este nevoie de parolă sau de înregistrare:\n${link}\n\nVă puteți conecta și în aplicația salonului cu această adresă de e-mail${phone ? ` sau cu numărul ${phone}` : ''}.\n\nDacă nu așteptați o invitație, ignorați acest mesaj.`,
  },
  bg: {
    subject: 'Покана за екипа',
    text: (org, link, phone) =>
      `${org} Ви кани в своя екип.\n\nЗа да се присъедините, отворете линка (валиден 7 дни) и влезте с кода, който ще изпратим на този имейл адрес. Не са нужни парола и регистрация:\n${link}\n\nМоже да влезете и в приложението на салона с този имейл адрес${phone ? ` или с номера ${phone}` : ''}.\n\nАко не очаквате покана, не обръщайте внимание на това съобщение.`,
  },
  hr: {
    subject: 'Pozivnica u tim',
    text: (org, link, phone) =>
      `${org} vas poziva u svoj tim.\n\nDa se pridružite, otvorite poveznicu (vrijedi 7 dana) i prijavite se kodom koji ćemo poslati na ovu e-mail adresu. Ne trebaju vam ni lozinka ni otvaranje računa:\n${link}\n\nU aplikaciju salona možete se prijaviti i ovom e-mail adresom${phone ? ` ili brojem ${phone}` : ''}.\n\nAko ne očekujete pozivnicu, zanemarite ovu poruku.`,
  },
  sl: {
    subject: 'Vabilo v ekipo',
    text: (org, link, phone) =>
      `${org} vas vabi v svojo ekipo.\n\nČe se želite pridružiti, odprite povezavo (velja 7 dni) in se prijavite s kodo, ki jo pošljemo na ta e-poštni naslov. Geslo in registracija nista potrebna:\n${link}\n\nV aplikacijo salona se lahko prijavite tudi s tem e-poštnim naslovom${phone ? ` ali številko ${phone}` : ''}.\n\nČe vabila niste pričakovali, prezrite to sporočilo.`,
  },
  da: {
    subject: 'Invitation til teamet',
    text: (org, link, phone) =>
      `${org} inviterer dig til at blive en del af teamet.\n\nÅbn linket (gælder i 7 dage), og log ind med den kode, vi sender til denne e-mailadresse. Du behøver hverken adgangskode eller at oprette en konto:\n${link}\n\nDu kan også logge ind i salonappen med denne e-mailadresse${phone ? ` eller nummeret ${phone}` : ''}.\n\nHvis du ikke venter en invitation, kan du se bort fra denne mail.`,
  },
  sv: {
    subject: 'Inbjudan till teamet',
    text: (org, link, phone) =>
      `${org} bjuder in dig till sitt team.\n\nFör att gå med öppnar du länken (gäller i 7 dagar) och loggar in med koden som vi skickar till den här e-postadressen. Du behöver varken lösenord eller skapa konto:\n${link}\n\nDu kan också logga in i salongsappen med den här e-postadressen${phone ? ` eller numret ${phone}` : ''}.\n\nOm du inte väntade dig någon inbjudan kan du bortse från det här mejlet.`,
  },
  fi: {
    subject: 'Kutsu tiimiin',
    text: (org, link, phone) =>
      `${org} kutsuu sinut tiimiinsä.\n\nLiity avaamalla linkki (voimassa 7 päivää) ja kirjautumalla koodilla, jonka lähetämme tähän sähköpostiosoitteeseen. Et tarvitse salasanaa etkä rekisteröitymistä:\n${link}\n\nVoit kirjautua myös salonkisovellukseen tällä sähköpostiosoitteella${phone ? ` tai numerolla ${phone}` : ''}.\n\nJos et odottanut kutsua, jätä viesti huomiotta.`,
  },
  el: {
    subject: 'Πρόσκληση στην ομάδα',
    text: (org, link, phone) =>
      `${org} σας προσκαλεί στην ομάδα.\n\nΓια να μπείτε, ανοίξτε τον σύνδεσμο (ισχύει για 7 ημέρες) και συνδεθείτε με τον κωδικό που θα στείλουμε σε αυτό το email. Δεν χρειάζεστε κωδικό πρόσβασης ούτε εγγραφή:\n${link}\n\nΜπορείτε επίσης να συνδεθείτε στην εφαρμογή του σαλονιού με αυτό το email${phone ? ` ή με τον αριθμό ${phone}` : ''}.\n\nΑν δεν περιμένατε πρόσκληση, αγνοήστε αυτό το μήνυμα.`,
  },
  hu: {
    subject: 'Meghívó a csapatba',
    text: (org, link, phone) =>
      `${org} meghívja Önt a csapatába.\n\nA csatlakozáshoz nyissa meg a linket (7 napig érvényes), és jelentkezzen be azzal a kóddal, amelyet erre az e-mail-címre küldünk. Sem jelszó, sem regisztráció nem szükséges:\n${link}\n\nA szalonalkalmazásba is bejelentkezhet ezzel az e-mail-címmel${phone ? ` vagy ezzel a telefonszámmal: ${phone}` : ''}.\n\nHa nem vár meghívót, hagyja figyelmen kívül ezt az üzenetet.`,
  },
};

const invitationGone = (): AppException =>
  new AppException(HttpStatus.GONE, 'INVITATION_EXPIRED', 'This invitation is no longer valid');

function statusOf(i: Invitation): InvitationResponse['status'] {
  if (i.acceptedAt) return 'accepted';
  if (i.revokedAt) return 'revoked';
  if (i.expiresAt.getTime() <= Date.now()) return 'expired';
  return 'pending';
}

/** Whether the member may see and cancel this invitation (owners: all of them). */
function managesAll(m: MembershipContext, i: Invitation): boolean {
  if (m.role === 'owner') return true;
  return i.role === 'staff' && i.locationIds.every((id) => m.locationIds.includes(id));
}

/** Match only the sign-in identifiers established for this account. */
function invitationRecipients(
  email: string | null,
  phone?: string | null,
): Prisma.InvitationWhereInput[] {
  const recipients: Prisma.InvitationWhereInput[] = [];
  if (email) recipients.push({ email });
  if (phone) recipients.push({ phone });
  return recipients;
}

function toResponse(i: Invitation): InvitationResponse {
  return {
    id: i.id,
    email: i.email,
    phone: i.phone,
    role: i.role,
    locationIds: i.locationIds,
    staffMemberId: i.staffMemberId,
    staffCategoryId: i.staffCategoryId,
    status: statusOf(i),
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
  };
}

/**
 * Inviting managers and staff by email, accepting, and removing people.
 * Owners invite anyone; managers invite staff to their own locations.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async create(
    m: MembershipContext,
    actorUserId: string,
    input: CreateInvitationInput,
  ): Promise<InvitationResponse> {
    if (m.role === 'manager') {
      const own = input.locationIds.every((id) => m.locationIds.includes(id));
      if (input.role !== 'staff' || !own) throw forbidden();
    }
    this.limiter.hit(`invite:org:${m.organizationId}`, 30, 60 * 60_000);
    const locations = await this.prisma.location.count({
      where: { id: { in: input.locationIds }, organizationId: m.organizationId },
    });
    if (locations !== new Set(input.locationIds).size) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Unknown location', [
        { path: 'locationIds', message: 'every location must belong to this organization' },
      ]);
    }
    if (input.staffCategoryId) {
      const category = await this.prisma.staffCategory.count({
        where: { id: input.staffCategoryId, organizationId: m.organizationId },
      });
      if (category === 0) {
        throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Unknown category', [
          { path: 'staffCategoryId', message: 'must be a category of this organization' },
        ]);
      }
    }
    const token = generateToken();
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: m.organizationId },
    });
    const invitation = await this.prisma.$transaction(async (tx) => {
      if (input.staffMemberId) {
        // Serialize with the departure's revocation of pending profile invitations.
        await lockStaff(tx, input.staffMemberId);
        const staff = await tx.staffMember.findFirst({
          where: { id: input.staffMemberId, locationId: { in: input.locationIds } },
          select: { leftAt: true, userId: true },
        });
        if (!staff) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            'VALIDATION_ERROR',
            'Unknown staff member',
            [{ path: 'staffMemberId', message: 'must be a staff member of the invited locations' }],
          );
        }
        if (staff.leftAt) throw notFound('Staff member');
        if (staff.userId) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'STAFF_ALREADY_LINKED',
            'This staff profile already belongs to an account',
          );
        }
      }
      // Serialize resends even if there is no previous row to lock.
      const key = `invitation:${organization.id}:${input.email}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const replaced = await tx.invitation.updateManyAndReturn({
        where: {
          organizationId: m.organizationId,
          email: input.email,
          expiresAt: { gt: new Date() },
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      // Replacing an invitation requires the same authority as cancelling it.
      if (replaced.some((i) => !managesAll(m, i))) throw forbidden();
      const member = await tx.membership.findFirst({
        where: { organizationId: m.organizationId, user: { email: input.email } },
      });
      if (member) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'ALREADY_MEMBER',
          'This person is already in the team',
        );
      }

      if (input.staffMemberId) {
        const profile = await lockStaffProfile(tx, input.staffMemberId, input.locationIds);
        if (!profile) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            'VALIDATION_ERROR',
            'Unknown staff member',
            [{ path: 'staffMemberId', message: 'must be a staff member of the invited locations' }],
          );
        }
        if (profile.userId) throw staffAlreadyLinked();
      }
      const created = await tx.invitation.create({
        data: {
          organizationId: m.organizationId,
          email: input.email,
          phone: input.phone ?? null,
          role: input.role,
          locationIds: input.locationIds,
          staffMemberId: input.staffMemberId ?? null,
          staffCategoryId: input.staffCategoryId ?? null,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + INVITATION_DAYS * DAY_MS),
          invitedByUserId: actorUserId,
        },
      });
      if (input.languages && input.staffMemberId) {
        await tx.staffMember.update({
          where: { id: input.staffMemberId },
          data: { languages: input.languages, version: { increment: 1 } },
        });
      }
      await this.record(tx, m, actorUserId, 'invitation.created', created.id, {
        role: input.role,
        withPhone: input.phone !== undefined,
        locationIds: input.locationIds,
      });
      return created;
    });
    const text = TEXTS[input.locale];
    await this.mail.sendWithDeadline(
      {
        to: input.email,
        senderName: organization.name,
        lang: input.locale,
        subject: `${text.subject} — ${organization.name}`,
        text: text.text(
          organization.name,
          `${this.config.APP_WEB_URL}/${input.locale}/invite/${token}`,
          input.phone ?? null,
        ),
      },
      { idempotencyKey: `invitation-${invitation.id}` },
    );
    return toResponse(invitation);
  }

  async list(m: MembershipContext): Promise<InvitationResponse[]> {
    const rows = await this.prisma.invitation.findMany({
      where: {
        organizationId: m.organizationId,
        revokedAt: null,
        createdAt: { gt: new Date(Date.now() - 30 * DAY_MS) },
        ...(m.role === 'owner' ? {} : { role: 'staff', locationIds: { hasSome: m.locationIds } }),
      },
      orderBy: { createdAt: 'desc' },
    });
    // A manager sees the invitations they could have sent and may cancel: staff, to their own
    // locations only (one that also names another location is the owner's to manage).
    return rows.filter((i) => managesAll(m, i)).map(toResponse);
  }

  async revoke(m: MembershipContext, actorUserId: string, invitationId: string): Promise<void> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { id: invitationId, organizationId: m.organizationId },
    });
    if (!invitation) throw notFound('Invitation');
    // Managers cancel only what they may send: staff invitations to their own locations.
    if (!managesAll(m, invitation)) throw forbidden();
    if (invitation.revokedAt) return;
    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.invitation.updateMany({
        where: { id: invitationId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (!revoked.count) throw invitationGone();
      await this.record(tx, m, actorUserId, 'invitation.revoked', invitationId);
    });
  }

  /** For the "join the team" page before signing in. */
  async preview(token: string): Promise<InvitationPreviewResponse> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { organization: true },
    });
    if (!invitation) throw notFound('Invitation');
    return {
      organizationName: invitation.organization.name,
      role: invitation.role,
      email: invitation.email,
      status: statusOf(invitation),
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  /** The signed-in user joins; their verified email must be the invited one. */
  async accept(userId: string, token: string): Promise<InvitationAcceptedResponse> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!invitation) throw notFound('Invitation');
    if (statusOf(invitation) !== 'pending') throw invitationGone();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.email !== invitation.email || !user.emailVerifiedAt) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'EMAIL_MISMATCH',
        'Sign in with the email address the invitation was sent to',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const taken = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (taken.count !== 1) throw invitationGone();
      const existing = await tx.membership.findUnique({
        where: { userId_organizationId: { userId, organizationId: invitation.organizationId } },
      });
      if (existing) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'ALREADY_MEMBER',
          'You are already in this team',
        );
      }
      // The link proves the email only; the invitation's number is not bound to the account.
      await this.join(tx, invitation, userId, false);
    });
    return { organizationId: invitation.organizationId, role: invitation.role };
  }

  /**
   * Sign-in with an email code: every pending invitation for this (just proven) address is
   * accepted at once, so an invited manager or staff member lands straight in their salon.
   * Teams the user already belongs to are skipped. Returns the teams joined.
   */
  async acceptPendingForEmail(
    tx: Prisma.TransactionClient,
    userId: string,
    email: string,
    /** A phone number proven by an SMS code: invitations sent to it are accepted too. */
    provenPhone?: string,
    /**
     * Whether the account was just created by this sign-in. Only then does the invitation's number
     * become the account's sign-in number without an SMS: the owner vouched for the person they
     * invited. A number written on an invitation never becomes a way into an EXISTING account
     * (someone else's, invited to a second salon) — otherwise any owner could invite that address
     * with their own number and sign in as them.
     */
    newAccount = false,
  ): Promise<InvitationAcceptedResponse[]> {
    // An SMS proves the phone. The address copied from an invitation may still be unverified.
    const verifiedEmail =
      !provenPhone ||
      (
        await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { emailVerifiedAt: true },
        })
      ).emailVerifiedAt;
    const pending = await tx.invitation.findMany({
      where: {
        OR: invitationRecipients(verifiedEmail ? email : null, provenPhone),
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    const joined: InvitationAcceptedResponse[] = [];
    for (const invitation of pending) {
      if (joined.some((j) => j.organizationId === invitation.organizationId)) continue;
      const member = await tx.membership.count({
        where: { userId, organizationId: invitation.organizationId },
      });
      if (member > 0) continue;
      const taken = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (taken.count !== 1) continue;
      const phoneTrusted =
        newAccount || (provenPhone !== undefined && invitation.phone === provenPhone);
      await this.join(tx, invitation, userId, phoneTrusted);
      joined.push({ organizationId: invitation.organizationId, role: invitation.role });
    }
    return joined;
  }

  /** Whether `email` has an invitation that can still be accepted. */
  async hasPending(email: string): Promise<boolean> {
    const count = await this.prisma.invitation.count({
      where: { email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    return count > 0;
  }

  /**
   * Sign-in by phone: the email of the newest invitation that can still be accepted and has
   * this number, or null.
   */
  async pendingEmailForPhone(phone: string): Promise<string | null> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { phone, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    return invitation?.email ?? null;
  }

  /** The calendar name of the staff profile an invitation links, for a new account's name. */
  async invitedStaffName(email: string): Promise<string | null> {
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        staffMemberId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!invitation?.staffMemberId) return null;
    const staff = await this.prisma.staffMember.findUnique({
      where: { id: invitation.staffMemberId },
    });
    return staff?.displayName ?? null;
  }

  /** Creates the membership for an invitation already marked accepted (inside `tx`). */
  private async join(
    tx: Prisma.TransactionClient,
    invitation: Invitation,
    userId: string,
    /** Whether the invitation's phone may become the account's sign-in number (see `acceptPendingForEmail`). */
    phoneTrusted: boolean,
  ): Promise<void> {
    // Locations may have been deleted since the invitation was sent.
    const locations = await tx.location.findMany({
      where: { id: { in: invitation.locationIds }, organizationId: invitation.organizationId },
      select: { id: true },
    });
    const category = invitation.staffCategoryId
      ? await tx.staffCategory.findUnique({ where: { id: invitation.staffCategoryId } })
      : null;
    const membership = await tx.membership.create({
      data: {
        userId,
        organizationId: invitation.organizationId,
        role: invitation.role,
        staffCategoryId: category?.id ?? null,
        locations: { create: locations.map((l) => ({ locationId: l.id })) },
      },
    });
    if (invitation.staffMemberId) {
      await tx.staffMember.updateMany({
        where: { id: invitation.staffMemberId, userId: null },
        data: { userId },
      });
    }
    if (invitation.phone && phoneTrusted) {
      // The person proved the number by SMS, or the account was created for this invitation and
      // the owner vouches for the number: the person can sign in by it from now on, unless the
      // account already has a number or another account uses this one.
      const taken = await tx.user.count({ where: { phone: invitation.phone } });
      if (taken === 0) {
        await tx.user.updateMany({
          where: { id: userId, phone: null },
          data: { phone: invitation.phone },
        });
      }
    }
    await this.audit.record(
      {
        organizationId: invitation.organizationId,
        actorUserId: userId,
        action: 'invitation.accepted',
        entityType: 'membership',
        entityId: membership.id,
        metadata: { invitationId: invitation.id, role: invitation.role },
      },
      tx,
    );
  }

  /** A departure is local. Keep the account and access to any other branch. */
  async closeStaffAccess(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    userId: string | null,
  ): Promise<void> {
    const organizationId = m.organizationId;
    const pending = {
      organizationId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    };
    await tx.invitation.updateMany({
      where: { ...pending, staffMemberId: staffId },
      data: { revokedAt: new Date() },
    });
    if (!userId) return;

    // Concurrent departures in different locations must agree on which one is last.
    await tx.$executeRaw`SELECT id FROM membership WHERE user_id = ${userId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
    const member = await tx.membership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      include: { user: { select: { email: true, emailVerifiedAt: true, phone: true } } },
    });
    if (!member) return;
    if (member.role === 'owner' || (member.role === 'manager' && m.role !== 'owner'))
      throw forbidden();
    const membershipId = member.id;
    await tx.membershipLocation.deleteMany({ where: { membershipId, locationId } });
    if (await tx.membershipLocation.count({ where: { membershipId } })) {
      await tx.membership.update({
        where: { id: membershipId },
        data: { version: { increment: 1 } },
      });
      return;
    }
    await this.endMembership(tx, m, actorUserId, member, locationId);
  }

  private async endMembership(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    actorUserId: string,
    member: {
      id: string;
      userId: string;
      role: string;
      user: { email: string | null; emailVerifiedAt: Date | null; phone: string | null };
    },
    locationId?: string,
  ) {
    // An older invitation for another sign-in address could otherwise re-add the member.
    const { email, emailVerifiedAt, phone } = member.user;
    await tx.invitation.updateMany({
      where: {
        organizationId: m.organizationId,
        ...(locationId ? { locationIds: { has: locationId } } : {}),
        OR: invitationRecipients(emailVerifiedAt ? email : null, phone),
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });
    await tx.membership.delete({ where: { id: member.id } });
    await this.record(tx, m, actorUserId, 'membership.removed', member.id, {
      userId: member.userId,
      role: member.role,
    });
  }

  /** Owner removes a manager or staff member; their staff profile stays in the calendar, unlinked. */
  async removeMember(
    m: MembershipContext,
    actorUserId: string,
    membershipId: string,
  ): Promise<void> {
    const member = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId: m.organizationId },
      include: { user: { select: { email: true, emailVerifiedAt: true, phone: true } } },
    });
    if (!member) throw notFound('Member');
    if (member.role === 'owner') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'CANNOT_REMOVE_OWNER',
        'The owner cannot be removed from the organization',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await this.endMembership(tx, m, actorUserId, member);
      await tx.staffMember.updateMany({
        where: { userId: member.userId, location: { organizationId: m.organizationId } },
        data: { userId: null },
      });
    });
  }

  private record(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    actorUserId: string,
    action: string,
    entityId: string,
    metadata?: Prisma.InputJsonValue,
  ): Promise<void> {
    return this.audit.record(
      {
        organizationId: m.organizationId,
        actorUserId,
        action,
        entityType: action.split('.')[0]!,
        entityId,
        metadata,
      },
      tx,
    );
  }
}
