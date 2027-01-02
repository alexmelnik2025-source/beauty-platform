import { OfflineBanner } from '../OfflineBanner';
import {
  memo,
  type ReactNode,
  useContext,
  useSyncExternalStore,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Clipboard, Platform, ScrollView, Share, Text, View } from 'react-native';
import type { BusinessApi, Location, StaffList } from '../api';
import { WEB_URL } from '../config';
import { errorText } from '../errors';
import { fill, LOCALES, type Dictionary } from '../i18n';
import { encodeQr, qrRuns } from '../qr';
import {
  bookingLinks,
  shareLink,
  shareText,
  type ShareResult,
  type ShareTools,
  type TextShareTools,
} from '../share';
import {
  BusinessNetworkContext,
  Button,
  Card,
  colors,
  ErrorText,
  Heading,
  LoadingCards,
  Pressable,
} from '../ui';
import { bookingLinkLabels, shareFeedback } from './bookingLinkLabels';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import { menuLocationCache } from './ClientsNowCard';
import { locationCache } from './MessagesScreen';
import { salonSelectionKey, type SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const noSubscription = () => () => {};

/** The global banner already announces the outage. Keep the recovery advice by the action. */
export function ActionError({
  message,
  t,
  keepNotice = false,
}: {
  message: string;
  t: Dictionary;
  keepNotice?: boolean;
}) {
  const network = useContext(BusinessNetworkContext);
  const banner = useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    () => !!network?.snapshot(),
  );
  if (message !== t.error.network || (!banner && !(network && keepNotice)))
    return <ErrorText>{message}</ErrorText>;
  return (
    <>
      {!banner && <OfflineBanner t={t} notice={{}} />}
      <Text style={{ color: colors.danger }}>{message.slice(message.indexOf('.') + 1).trim()}</Text>
    </>
  );
}

const staffCache = new SalonReadCache<StaffList>();

// A completed read can be reused on return. An unfinished read belongs to the
// visit that started it: a new visit can fetch immediately, even on a slow connection.
export function readWhileOpen<T>(
  cache: SalonReadCache<T>,
  salon: SalonChoice,
  signal: AbortSignal,
  fetchValue: () => Promise<T>,
  key = '',
): Promise<T> {
  return cache.read(salon, fetchValue, key, signal);
}

interface Props {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  onBack: () => void;
}

async function readLocation(api: BusinessApi, salon: SalonChoice) {
  const value = await api.location(salon.orgId, salon.locationId);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid location');
  }
  return value;
}

function salonName(location: Location, salon: SalonChoice) {
  return (typeof location.name === 'string' && location.name.trim()) || salon.locationName;
}

function salonLinks({ slug, defaultLocale }: Location) {
  // Match the booking site's fallback when the location response omits its language.
  const language = typeof defaultLocale === 'string' ? defaultLocale.trim() : '';
  const supported = [...LOCALES, 'tr', 'sq'] as const;
  return bookingLinks(WEB_URL, {
    slug,
    defaultLocale: supported.find((locale) => locale === language) ?? 'pl',
  });
}

function hasStaffId(staff: StaffList[number]) {
  return typeof staff?.id === 'string' && staff.id.trim().length > 0;
}

function shareBooking(t: Dictionary, name: string, url: string) {
  return shareLink(
    { message: fill(t.bookingLink.message, { name, url }), url, title: name },
    shareTools(),
  );
}

export function MenuBookingLink({
  api,
  t,
  salon,
  onOpen,
}: Omit<Props, 'onBack'> & { onOpen: () => void }) {
  const [location, setLocation] = useState<Location | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, retry] = useState(0);
  const [pending, setPending] = useState(false);
  const sharing = useRef(false);
  const [result, setResult] = useState<ShareResult | null>(null);
  useEffect(() => {
    const scope = new AbortController();
    setFailure(null);
    const calendarLocation = menuLocationCache.peek(salon, salonSelectionKey(salon));
    const request = calendarLocation
      ? Promise.resolve(calendarLocation)
      : readWhileOpen(locationCache, salon, scope.signal, () => readLocation(api, salon));
    request.then(
      (value) => {
        if (!scope.signal.aborted) setLocation(value);
      },
      (cause) => {
        if (!scope.signal.aborted) setFailure({ cause });
      },
    );
    return () => scope.abort();
  }, [api, salon, attempt]);
  const url = location && salonLinks(location)?.booking;
  async function share() {
    if (!location || !url || sharing.current) return;
    sharing.current = true;
    setPending(true);
    setResult(null);
    try {
      setResult(await shareBooking(t, salonName(location, salon), url));
    } finally {
      sharing.current = false;
      setPending(false);
    }
  }

  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.bookingLink.open}
        onPress={onOpen}
        style={styles.cardTitle}
      >
        <Text style={styles.qrTitle}>{t.businessMenu.booking}</Text>
        <Text style={{ color: colors.text }} aria-hidden>
          ›
        </Text>
      </Pressable>
      {url ? (
        <Text selectable style={styles.link}>
          {url}
        </Text>
      ) : null}
      {failure ? (
        <>
          <ActionError message={errorText(failure.cause, t) || t.error.network} t={t} />
          <Button kind="secondary" label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      ) : location && !url ? (
        <ErrorText>{fill(t.salon.missing, { list: t.businessMenu.booking })}</ErrorText>
      ) : null}
      <Button
        label={t.businessMenu.share}
        disabled={!url || pending}
        onPress={() => void share()}
      />
      <ShareFeedback
        t={t}
        result={result}
        copied={t.bookingLink.copied}
        failed={t.bookingLink.failed}
      />
    </Card>
  );
}

/**
 * Task 152: "Link do rezerwacji" — the owner or a manager sees the salon's booking link and
 * sends it on (Instagram bio, WhatsApp…). When online booking is off, a hint says so.
 * Task 354: below it the salon's QR code — shown at the front desk or screenshotted for print.
 * Task 355: the short link (Instagram bio, business card) and the booking button for the salon's
 * own website, as in the cabinet's "Udostępnij".
 * Task Q2: the QR code of each specialist (their mirror, their business card) — the client books
 * with that person, and "Skąd przyszli" in the reports counts the visits from each code.
 */
export function BookingLinkScreen(props: Props) {
  const key = JSON.stringify([props.salon.orgId, props.salon.locationId]);
  return <BookingLinks key={key} {...props} />;
}

function BookingLinks(props: Props) {
  const { api, t, salon, onBack } = props;
  const b = t.bookingLink;
  const labels = bookingLinkLabels(t);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [location, setLocation] = useState<Location | null>(null);
  const [team, setTeam] = useState<StaffList>([]);

  const [qrStaff, setQrStaff] = useState('');
  const [staffInfo, setStaffInfo] = useState<{ id: string; result: ShareResult } | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [staffFailure, setStaffFailure] = useState<{ cause: unknown } | null>(null);
  const [locationAttempt, retryLocation] = useState(0);
  const [staffAttempt, retryStaff] = useState(0);
  const [info, setInfo] = useState<ShareResult | null>(null);
  const [shortInfo, setShortInfo] = useState<ShareResult | null>(null);
  const [embedInfo, setEmbedInfo] = useState<ShareResult | null>(null);
  const sharing = useRef(false);
  const [sharePending, setSharePending] = useState(false);

  const { orgId, locationId } = salon;
  useEffect(() => {
    const scope = new AbortController();
    setFailure(null);
    readWhileOpen(
      locationCache,
      salon,
      scope.signal,
      () => readLocation(api, salon),
      salonSelectionKey(salon),
    ).then(
      (loc) => {
        if (!scope.signal.aborted) setLocation(loc);
      },
      (cause: unknown) => {
        if (!scope.signal.aborted) setFailure({ cause });
      },
    );
    return () => scope.abort();
  }, [api, salon, orgId, locationId, locationAttempt]);

  // Keep the first request alive if the user collapses the QR section.
  const loadStaff = expanded !== null;
  useEffect(() => {
    if (!loadStaff) return;
    const scope = new AbortController();
    setStaffFailure(null);
    readWhileOpen(
      staffCache,
      salon,
      scope.signal,
      async () => {
        const list = await api.staff(orgId, locationId);
        if (!Array.isArray(list)) throw new Error('Invalid staff list');
        return list;
      },
      salonSelectionKey(salon),
    ).then(
      (team) => {
        if (!scope.signal.aborted) setTeam(team);
      },
      (cause: unknown) => {
        if (!scope.signal.aborted) setStaffFailure({ cause });
      },
    );
    return () => scope.abort();
  }, [api, salon, orgId, locationId, staffAttempt, loadStaff]);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  function readError(failed: { cause: unknown }, retry: () => void) {
    return (
      <View style={{ gap: 8 }}>
        <ActionError message={errorText(failed.cause, t) || t.error.network} t={t} />
        <Button kind="secondary" label={t.retry} onPress={retry} />
      </View>
    );
  }

  const links = useMemo(() => location && salonLinks(location), [location]);
  const staff = useMemo(
    () =>
      team.filter(
        (s) =>
          hasStaffId(s) &&
          s.active &&
          typeof s.displayName === 'string' &&
          s.displayName.trim() &&
          links?.staffQr(s.id),
      ),
    [team, links],
  );
  const name = location ? salonName(location, salon) : '';
  const specialist = staff.find((s) => s.id === qrStaff);
  const specialistLink = links && specialist ? links.staffQr(specialist.id) : null;
  const selectStaff = useCallback((id: string) => {
    setQrStaff((current) => (current === id ? '' : id));
    setStaffInfo(null);
  }, []);

  async function shareOnce(action: () => Promise<void>) {
    if (sharing.current) return;
    sharing.current = true;
    setSharePending(true);
    try {
      await action();
    } finally {
      sharing.current = false;
      setSharePending(false);
    }
  }

  const share = async () => {
    if (!location || !links) return;
    setInfo(null);
    const result = await shareBooking(t, name, links.booking);
    setInfo(result);
  };

  const shareShort = async () => {
    if (!location || !links) return;
    setShortInfo(null);
    setShortInfo(await shareBooking(t, name, links.short));
  };

  const copyShort = async () => {
    if (!links) return;
    setShortInfo(null);
    try {
      if (Platform.OS === 'web') await navigator.clipboard.writeText(links.short);
      else Clipboard.setString(links.short);
      setShortInfo('copied');
    } catch {
      setShortInfo('failed');
    }
  };

  /**
   * Task Q2: "Udostępnij link specjalisty" — the chosen specialist's link (the same one their QR
   * code opens) goes to a message, the Instagram bio or the clipboard.
   */
  const shareStaff = async () => {
    if (!location || !specialist || !specialistLink) return;
    const url = specialistLink;
    const content = {
      message: fill(b.staffQrMessage, { name: specialist.displayName, salon: name, url }),
      url,
      title: specialist.displayName,
    };
    setStaffInfo(null);
    const result = await shareLink(content, shareTools());
    setStaffInfo({ id: specialist.id, result });
  };

  const shareEmbed = async () => {
    if (!links) return;
    setEmbedInfo(null);
    const result = await shareText({ title: b.embedTitle, message: links.embed }, codeShareTools());
    setEmbedInfo(result);
  };

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Button kind="link" label={b.back} onPress={onBack} />
      <Heading>{b.title}</Heading>
      {failure ? readError(failure, () => retryLocation((n) => n + 1)) : null}
      {!location ? (
        failure ? null : (
          <Text style={styles.muted}>{t.loading}</Text>
        )
      ) : !links ? (
        <Text role="status" accessibilityLiveRegion="polite" style={styles.muted}>
          {fill(t.salon.missing, { list: b.title })}
        </Text>
      ) : (
        <>
          <Card>
            <Text role="heading" style={styles.qrTitle}>
              {b.shortTitle}
            </Text>
            <Text
              selectable
              style={styles.link}
              accessibilityLabel={`${b.shortTitle}: ${links.short}`}
            >
              {links.short}
            </Text>
            <Button
              label={t.businessMenu.share}
              a11yLabel={`${t.businessMenu.share}: ${name}`}
              disabled={sharePending}
              onPress={() => void shareOnce(shareShort)}
            />
            <Button
              kind="secondary"
              label={labels.copy}
              disabled={sharePending}
              onPress={() => void shareOnce(copyShort)}
            />
            <ShareFeedback t={t} result={shortInfo} copied={b.copied} failed={labels.manual} />
          </Card>
          {!location.onlineBookingEnabled ? <Text style={styles.warn}>{b.offline}</Text> : null}
          <Button
            kind="link"
            label={t.navigation.more}
            expanded={!!expanded}
            onPress={() => setExpanded(!expanded)}
          />
          {expanded ? (
            <>
              <Card>
                <Text
                  selectable
                  style={styles.link}
                  accessibilityLabel={`${b.title}: ${links.booking}`}
                >
                  {links.booking}
                </Text>
              </Card>
              <Button
                kind="secondary"
                label={b.share}
                a11yLabel={`${b.share}: ${name}`}
                disabled={sharePending}
                onPress={() => void shareOnce(share)}
              />
              <ShareFeedback t={t} result={info} copied={b.copied} failed={b.failed} />
              <SalonQr link={links.qr} name={name} t={t} />
              {staffFailure ? readError(staffFailure, () => retryStaff((n) => n + 1)) : null}
              {staff.length > 0 ? (
                <Card>
                  <Text role="heading" style={styles.qrTitle}>
                    {b.staffQrTitle}
                  </Text>
                  <View style={styles.chips} role="group" accessibilityLabel={b.staffQrTitle}>
                    {staff.map((s) => (
                      <StaffChip
                        key={s.id}
                        id={s.id}
                        name={s.displayName}
                        selected={s.id === qrStaff}
                        onSelect={selectStaff}
                      />
                    ))}
                  </View>
                  {specialist && specialistLink ? (
                    <View
                      key={specialist.id}
                      style={styles.staffBlock}
                      role="group"
                      accessibilityLabel={specialist.displayName}
                    >
                      <SalonQr
                        link={specialistLink}
                        name={name}
                        staffName={specialist.displayName}
                        t={t}
                      />
                      <Button
                        kind="secondary"
                        label={b.staffQrShare}
                        disabled={sharePending}
                        onPress={() => void shareOnce(shareStaff)}
                      />
                      <ShareFeedback
                        t={t}
                        result={staffInfo?.id === specialist.id ? staffInfo.result : null}
                        copied={b.copied}
                        failed={b.failed}
                      />
                    </View>
                  ) : null}
                </Card>
              ) : null}
              <Card>
                <Text role="heading" style={styles.qrTitle}>
                  {b.embedTitle}
                </Text>
                <Text selectable style={styles.code} accessibilityLabel={b.embedTitle}>
                  {links.embed}
                </Text>
                <Text style={styles.muted}>{labels.embedHint}</Text>
                <Button
                  kind="secondary"
                  label={b.embedCopy}
                  a11yLabel={`${b.embedCopy}: ${b.embedTitle}`}
                  disabled={sharePending}
                  onPress={() => void shareOnce(shareEmbed)}
                />
                <ShareFeedback t={t} result={embedInfo} copied={b.codeCopied} failed={b.failed} />
              </Card>
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

/**
 * «Моя ссылка для записи»: the specialist's own link and QR code. It is the link of "Kod QR
 * specjalisty", so the booking page offers this specialist first and the salon counts its visits.
 */
export function MyLinkScreen({
  api,
  t,
  salon,
  staff,
  onBack,
}: Props & { staff: StaffList[number] }) {
  const s = t.mySpace;
  const [location, setLocation] = useState<Location | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [attempt, retry] = useState(0);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ copy: boolean; result: ShareResult } | null>(null);
  const busy = useRef(false);
  const { orgId, locationId } = salon;
  useEffect(() => {
    const scope = new AbortController();
    setFailure(null);
    // Always fresh: online booking may have been turned off since the menu was opened.
    withNetworkTimeout(readLocation(api, salon), scope.signal).then(
      (value) => !scope.signal.aborted && setLocation(value),
      (cause: unknown) => !scope.signal.aborted && setFailure({ cause }),
    );
    return () => scope.abort();
  }, [api, salon, orgId, locationId, attempt]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const bookable = staff.active && hasStaffId(staff) && location?.onlineBookingEnabled;
  const url = (bookable && salonLinks(location)?.staffPage(staff)) || null;
  async function run(copy: boolean, action: (url: string) => Promise<ShareResult>) {
    if (!url || busy.current) return;
    busy.current = true;
    setPending(true);
    setFeedback(null);
    try {
      setFeedback({ copy, result: await action(url) });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const send = (link: string) =>
    shareLink(
      {
        message: fill(t.bookingLink.staffQrMessage, {
          name: staff.displayName,
          salon: salonName(location!, salon),
          url: link,
        }),
        url: link,
        title: staff.displayName,
      },
      shareTools(),
    );
  const copy = async (link: string): Promise<ShareResult> => {
    try {
      if (Platform.OS === 'web') await navigator.clipboard.writeText(link);
      else Clipboard.setString(link);
      return 'copied';
    } catch {
      return 'failed';
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.start}>
        <Button kind="link" label={`‹ ${t.navigation.more}`} onPress={onBack} />
      </View>
      <Heading>{s.linkTitle}</Heading>
      {failure ? (
        <>
          <ActionError message={errorText(failure.cause, t) || t.error.network} t={t} />
          <Button kind="secondary" label={t.retry} onPress={() => retry((n) => n + 1)} />
        </>
      ) : !location ? (
        <LoadingCards label={t.loading} />
      ) : !url ? (
        <Text role="status" style={styles.note}>
          {!staff.active
            ? s.inactive
            : !location.onlineBookingEnabled
              ? s.off
              : fill(t.salon.missing, { list: t.bookingLink.title })}
        </Text>
      ) : (
        <>
          <Text style={styles.muted}>{s.linkLead}</Text>
          <Card>
            {/* Short to read; the whole address when it has to be copied by hand. */}
            <Text selectable testID="my-link" style={styles.myLink}>
              {feedback?.copy && feedback.result === 'failed'
                ? url
                : url.slice(url.lastIndexOf('/s/') + 3).replace('/', ' / ')}
            </Text>
            <View style={styles.pair}>
              <View style={styles.half}>
                <Button
                  kind="secondary"
                  label={s.copy}
                  disabled={pending}
                  onPress={() => void run(true, copy)}
                />
              </View>
              <View style={styles.half}>
                <Button label={s.send} disabled={pending} onPress={() => void run(false, send)} />
              </View>
            </View>
            <ShareFeedback
              t={t}
              result={feedback?.result ?? null}
              copied={t.bookingLink.copied}
              failed={feedback?.copy ? s.copyFailed : t.bookingLink.failed}
            />
          </Card>
          <Card>
            <View style={styles.qrRow}>
              <View style={styles.smallQr}>
                <QrCode
                  link={url}
                  label={fill(t.bookingLink.staffQrAlt, { name: staff.displayName })}
                  testID="my-qr"
                />
              </View>
              <View style={styles.qrWords}>
                <Text style={styles.qrTitle}>{t.bookingLink.qrTitle}</Text>
                <Text style={styles.muted}>{t.bookingLink.qrScan}</Text>
              </View>
            </View>
          </Card>
          <Text style={styles.note}>{fill(s.hint, { salon: salonName(location, salon) })}</Text>
        </>
      )}
    </ScrollView>
  );
}

function ShareFeedback({
  t,
  result,
  copied,
  failed,
}: {
  t: Dictionary;
  result: ShareResult | null;
  copied: string;
  failed: string;
}) {
  if (!result) return null;
  return (
    <Text
      role="status"
      accessibilityLiveRegion="polite"
      style={result === 'failed' ? styles.shareError : styles.info}
    >
      {shareFeedback(t, result, copied, failed)}
    </Text>
  );
}

const StaffChip = memo(function StaffChip({
  id,
  name,
  selected,
  onSelect,
}: {
  id: string;
  name: string;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityLabel={name}
      accessibilityRole="button"
      aria-pressed={selected}
      accessibilityState={{ selected }}
      onPress={() => onSelect(id)}
      style={[styles.chip, selected && styles.chipOn]}
    >
      <Text style={[styles.chipText, selected && { color: colors.onAccent }]}>{name}</Text>
    </Pressable>
  );
});

/** Pixels per module: a typical salon link (version 3–5, 29–37 modules) is ~240–300 px wide. */
const MODULE = 7;
/** Light border around the code (4 modules, as the standard asks) — scanners need it. */
const QUIET = 4;

/** The QR code drawn with plain Views — one per horizontal run of dark modules. */
const QrCode = memo(function QrCode(props: {
  link: string;
  label: string;
  testID: string;
  children?: ReactNode;
}) {
  const { link, label, testID, children } = props;
  const qr = useMemo(() => encodeQr(link), [link]);
  const [availableWidth, setAvailableWidth] = useState(0);
  const modulesPerSide = qr.size + QUIET * 2;
  const moduleSize = Math.min(MODULE, Math.floor(availableWidth / modulesPerSide));
  const side = modulesPerSide * moduleSize;
  const modules = useMemo(
    () =>
      moduleSize > 0 &&
      qrRuns(qr).map((r) => (
        <View
          key={`${r.x}-${r.y}`}
          style={[
            styles.module,
            {
              left: (r.x + QUIET) * moduleSize,
              top: (r.y + QUIET) * moduleSize,
              width: r.length * moduleSize,
              height: moduleSize,
            },
          ]}
        />
      )),
    [moduleSize, qr],
  );
  return (
    <View
      style={styles.qrCard}
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
    >
      <View
        role="img"
        accessibilityLabel={label}
        testID={testID}
        style={[styles.qr, { width: side, height: side }]}
      >
        {modules}
      </View>
      {children}
    </View>
  );
});

const SalonQr = memo(function SalonQr(props: {
  link: string;
  name: string;
  staffName?: string;
  t: Dictionary;
}) {
  const { link, name, staffName, t } = props;
  const b = t.bookingLink;
  const code = (
    <QrCode
      link={link}
      label={staffName ? fill(b.staffQrAlt, { name: staffName }) : b.qrAlt}
      testID={staffName ? 'staff-qr' : 'salon-qr'}
    >
      <Text style={styles.qrName}>{name}</Text>
      {staffName ? <Text style={styles.qrName}>{staffName}</Text> : null}
      <Text style={styles.qrScan}>{b.qrScan}</Text>
      <Text selectable style={[styles.muted, styles.qrCaption]}>
        {staffName ? link : link.replace(/^https?:\/\//, '').replace(/\?.*$/, '')}
      </Text>
    </QrCode>
  );
  // A specialist's code sits inside the "Kod QR specjalisty" card.
  if (staffName) return code;
  return (
    <Card>
      <Text role="heading" style={styles.qrTitle}>
        {b.qrTitle}
      </Text>
      {code}
    </Card>
  );
});

/** What this platform can share with: the share sheet on phones, the browser's tools on the web. */
function shareTools(): ShareTools {
  if (Platform.OS !== 'web') {
    // The link is in the message already (iOS would add `url` a second time).
    return { native: (c) => Share.share({ message: c.message, title: c.title }) };
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    webShare: nav?.share ? (data) => nav.share(data) : undefined,
    copy: nav ? (text) => nav.clipboard.writeText(text) : undefined,
  };
}

/**
 * The website code is pasted into a site, so in the web preview it is copied straight away; on a
 * phone the share sheet opens (it has "Copy", mail and notes).
 */
function codeShareTools(): TextShareTools {
  if (Platform.OS !== 'web') {
    return { native: (c) => Share.share({ message: c.message, title: c.title }) };
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return { copy: nav ? (text) => nav.clipboard.writeText(text) : undefined };
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  link: { fontSize: 16, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  start: { flexDirection: 'row' },
  note: {
    padding: 16,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.soft,
    color: colors.ink,
    fontSize: 15,
    lineHeight: 21,
  },
  warn: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  info: { color: colors.success, fontSize: 15 },
  shareError: { color: colors.danger, fontSize: 15 },
  cardTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  qrTitle: { flexShrink: 1, fontSize: 17, fontWeight: '700', color: colors.ink },
  myLink: { textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  half: { flexGrow: 1, flexBasis: 120 },
  qrRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  // Big enough to be read from this screen by another phone.
  smallQr: { width: 176, minHeight: 164 },
  qrWords: { flexGrow: 1, flexShrink: 1, flexBasis: 100, gap: 4 },
  qrCard: { alignItems: 'center', gap: 4, paddingVertical: 8 },
  qr: { backgroundColor: colors.qrPaper, position: 'relative' },
  module: { position: 'absolute', backgroundColor: colors.qrInk },
  qrName: {
    maxWidth: '100%',
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    color: colors.ink,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  staffBlock: { gap: 8 },
  chip: {
    minHeight: 44,
    minWidth: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 22, // Keep the 44-point pill ends even when the label wraps.
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, color: colors.ink },
  qrCaption: { maxWidth: '100%', textAlign: 'center' },
  qrScan: { maxWidth: '100%', textAlign: 'center', fontSize: 15, color: colors.ink },
  code: {
    fontSize: 13,
    color: colors.ink,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
}));
