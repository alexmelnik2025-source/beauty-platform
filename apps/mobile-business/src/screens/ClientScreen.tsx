import { FormScrollView as ScrollView } from '../FormScrollView';
import { chipStyles } from './chipStyles';
import { FormField } from '../formFields';
import { useClearFormDraft, useFormDraft } from '../formDrafts';
import {
  useCallback,
  useContext,
  useSyncExternalStore,
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Linking, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type CustomerDetail,
  type GuardedClient,
  type Locale,
  type LoyaltyAccount,
} from '../api';
import {
  ClientRead,
  birthdayText,
  clientInitials,
  canEditNotes,
  completedCount,
  parseBirthday,
  dateIn,
  addTag,
  parseTags,
  productsTotal,
  splitVisits,
  suggestTags,
  visitWhen,
  type ClientVisit,
} from '../clients';
import { formatPrice, todayIn } from '../day';
import { starsText } from '../reports';
import { OfflineError } from '../network';
import { errorText } from '../errors';
import {
  contactFieldProblem,
  contactsChange,
  contactsForm,
  existingClient,
  type ContactsForm,
} from '../clientContacts';
import { presetForClient, type ClientProblem } from '../newVisit';
import type { NewVisitPreset } from '../waitlist';
import { dialForTimeZone, usPhone } from '../phone';
import { fill, type Dictionary } from '../i18n';
import { currencySign } from '../money';
import {
  BusinessNetworkContext,
  Button,
  Card,
  colors,
  Disclosure,
  ErrorText,
  Heading,
  LoadingCards,
  Pressable,
} from '../ui';
import { MergeCards } from './MergeCards';
import { ClientBonusSection } from './ClientBonusSection';
import { ClientPhotos } from './ClientPhotos';
import { finishWords } from './finishWords';
import { ClientContactsFields, useClientLayout } from './ClientContactsFields';
import { csvTools } from './csvTools';
import { eraseErrorText, shareExport } from '../clientPrivacy';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const noSubscription = () => () => {};

// GET requests wait for the banner's retry instead of rejecting immediately.
export function useClientReadRetry() {
  const network = useContext(BusinessNetworkContext);
  return useSyncExternalStore(
    network?.subscribe ?? noSubscription,
    () => network?.snapshot()?.retry,
  );
}

// Keep only recent, successful reads within one active client list. A visible
// row can already be fetching the detail for its last-visit date.
function recentReads<T>(fetch: (key: string, signal?: AbortSignal) => Promise<T>) {
  const entries = new Map<
    string,
    { request: Promise<T>; expires: number; version?: number; signal?: AbortSignal }
  >();
  return (key: string, signal?: AbortSignal, version?: number) => {
    const old = entries.get(key);
    if (old && old.version === version && old.expires > Date.now() && !old.signal?.aborted)
      return old.request;
    entries.delete(key);
    if (entries.size >= 50) entries.delete(entries.keys().next().value!);
    const entry = { request: fetch(key, signal), expires: Date.now() + 30_000, version, signal };
    entries.set(key, entry);
    entry.request.then(
      () => {
        if (!signal?.aborted) entry.signal = undefined;
      },
      () => {
        if (entries.get(key) === entry) entries.delete(key);
      },
    );
    return entry.request;
  };
}

function checkedCustomer(detail: CustomerDetail, id: string) {
  if (detail?.id !== id) throw new ApiError(200, 'Unexpected customer ID');
  return detail;
}

export function clientReads(api: BusinessApi, { orgId, locationId }: SalonChoice) {
  return {
    detail: recentReads(async (id, signal) => {
      const detail = await api.customer(orgId, id, signal);
      // Reject before caching so an immediate retry requests the correct card.
      return checkedCustomer(detail, id);
    }),
    loyalty: recentReads((id, signal) => api.loyaltyAccount(orgId, id, signal)),
    protection: recentReads((id, signal) => api.guardClient(orgId, locationId, id, signal)),
    labels: recentReads((_, signal) => api.customerTags(orgId, signal)),
    rights: recentReads((_, signal) => api.permissions(orgId, signal)),
    program: recentReads((_, signal) => api.loyaltyProgram(orgId, signal)),
  };
}

type Reads = ReturnType<typeof clientReads>;

export function loadClientCard(
  reads: Reads,
  id: string,
  role: SalonChoice['role'],
  apply: {
    version?: number;
    registerRetry?: (retry: () => void) => void;
    client: (value: CustomerDetail) => void;
    start: () => void;
    error: (e: unknown) => void;
    account: (value: LoyaltyAccount) => void;
    guard: (value: GuardedClient) => void;
    labels: (tags: string[]) => void;
    rights: (me: Parameters<typeof canEditNotes>[0]) => void;
  },
) {
  const detail = new ClientRead();
  const loyalty = new ClientRead();
  const protection = new ClientRead();
  const labels = new ClientRead();
  const rights = new ClientRead();
  const readDetail = () =>
    detail.run(
      (signal) => {
        apply.start();
        return reads.detail(id, signal, apply.version);
      },
      apply.client,
      apply.error,
    );
  apply.registerRetry?.(readDetail);
  readDetail();
  // Each optional section owns its retry. Access errors leave it hidden.
  if (role !== 'staff') {
    loyalty.run((signal) => reads.loyalty(id, signal), apply.account);
    protection.run((signal) => reads.protection(id, signal), apply.guard);
    labels.run(
      (signal) => reads.labels('', signal),
      (r) =>
        apply.labels(
          Array.isArray(r?.tags)
            ? r.tags.flatMap((item) => (typeof item?.tag === 'string' ? [item.tag] : []))
            : [],
        ),
    );
  }
  rights.run(
    (signal) => reads.rights('', signal),
    ({ me }) => apply.rights(me),
  );
  return () => {
    for (const read of [detail, loyalty, protection, labels, rights]) read.cancel();
  };
}

/**
 * One client: contacts (call / SMS), tags, note, marketing consent and the visits in this salon.
 * What is visible is decided by the server: a specialist gets only their own clients and visits,
 * contacts and notes only with the permission (the fields come as null).
 */
type ClientScreenProps = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  id: string;
  timeZone: string;
  /** Task 332: shown at the top when the card opens (the client was just added). */
  notice?: string;
  initialClient?: Pick<CustomerDetail, 'name' | 'version'>;
  reads?: Reads;
  onWrite?: () => void;
  onMerged?: () => void;
  onErased?: () => void;
  /** N11: "Powtórz" on the photos — absent when this person may not add visits. */
  onBookAgain?: (preset: NewVisitPreset) => void;
  onBack: () => void;
};

// A pending save belongs to the original card, even when navigation reuses the screen.
export function ClientScreen(props: ClientScreenProps) {
  return (
    <ClientCard
      key={JSON.stringify([props.salon.orgId, props.salon.locationId, props.id])}
      {...props}
    />
  );
}

function historyRows<T>(rows: T[]): T[] {
  return Array.isArray(rows) ? rows.filter(Boolean) : [];
}

function ClientCard(props: ClientScreenProps) {
  const { api, t, salon, id, onBack } = props;
  const { stacked, measure } = useClientLayout(20);
  const c = t.clients;
  const [detail, setClient] = useState<CustomerDetail | null>(null);
  const client = useMemo(
    () =>
      detail && {
        ...detail,
        summary: detail.summary ?? {},
        visits: historyRows(detail.visits),
        products: {
          purchases: historyRows(detail.products?.purchases),
          totals: historyRows(detail.products?.totals),
        },
      },
    [detail],
  );
  const [photosOpen, setPhotosOpen] = useState(false);
  const retryDetail = useRef<(() => void) | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryRead = useClientReadRetry();
  const [downloading, setDownloading] = useState(false);
  const saving = useRef(false);
  const [noteError, setNoteError] = useState('');
  const [birthdayError, setBirthdayError] = useState('');
  const [releaseError, setReleaseError] = useState('');
  const [verification] = useState(() => new ClientRead());
  const mounted = useRef(false);
  const [mayEdit, setMayEdit] = useState(salon.role !== 'staff');
  const [ownOnly, setOwnOnly] = useState(false);
  const [editing, setEditing] = useFormDraft(`client.${id}.editing`, false);
  const [note, setNote] = useFormDraft(`client.${id}.note`, '');
  const [tags, setTags] = useFormDraft(`client.${id}.tags`, '');
  /** Task 226: the salon's labels, offered while editing (owners and managers). */
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(props.notice ?? '');
  const [busy, setBusy] = useState(false);
  /** Task 333: the name, phone, email and language being changed, and what to fix. */
  const [contacts, setContacts] = useFormDraft<ContactsForm | null>(`client.${id}.contacts`, null);
  const clearClientDrafts = useClearFormDraft(`client.${id}.`);
  const erased = useRef(false);
  const notifyErased = useCallback(() => {
    if (erased.current) return;
    erased.current = true;
    props.onErased?.();
  }, [props.onErased]);
  // Another device may have erased this client since the draft was saved.
  useEffect(() => {
    if (client?.anonymizedAt) {
      clearClientDrafts();
      notifyErased();
    }
  }, [client?.anonymizedAt, clearClientDrafts, notifyErased]);
  const [contactsError, setContactsError] = useState('');
  const [contactsProblem, setContactsProblem] = useState<ClientProblem | null>(null);
  const [duplicate, setDuplicate] = useState<ReturnType<typeof existingClient>>(null);
  const [account, setAccount] = useState<LoyaltyAccount | null>(null);
  /** Task 161c: the cancellation-protection mark (owners and managers). */
  const [guard, setGuard] = useState<GuardedClient | null>(null);
  const [releasing, setReleasing] = useState(false);
  const currentRuleId = useId();
  const [ruleOpen, setRuleOpen] = useState(false);
  const [ruleFeedback, setRuleFeedback] = useState<{ text: string; bad: boolean } | null>(null);
  const [releaseNote, setReleaseNote] = useState('');
  /** Task 241: the birthday editor (owners and managers), day and month as typed. */
  const [birthdayProblem, setBirthdayProblem] = useState<'day' | 'month' | null>(null);
  const [birthdayEdit, setBirthdayEdit] = useFormDraft<{ day: string; month: string } | null>(
    `client.${id}.birthdayEdit`,
    null,
  );
  /** Task 334: "Usuń dane klienta" asks first. */
  const [erasing, setErasing] = useState(false);
  /** Task 334: what happened, shown inside the card (it is at the bottom of a long screen). */
  const [privacyNote, setPrivacyNote] = useState<{ text: string; bad: boolean } | null>(null);

  const changeContacts = useCallback(
    (next: ContactsForm) => {
      if (!contacts) return;
      if (duplicate && next[duplicate.field] !== contacts[duplicate.field]) setDuplicate(null);
      if (contactsProblem && next[contactsProblem] !== contacts[contactsProblem])
        setContactsProblem(null);
      setContacts(next);
    },
    [contacts, duplicate, contactsProblem, setContacts],
  );

  const reads = useMemo(
    () => (loadAttempt === 0 && props.reads ? props.reads : clientReads(api, salon)),
    [api, salon.orgId, salon.locationId, salon.role, props.reads, loadAttempt],
  );
  useEffect(() => {
    mounted.current = true;
    const cancel = loadClientCard(reads, id, salon.role, {
      registerRetry: (retry) => {
        retryDetail.current = retry;
      },
      start: () => setError(''),
      version: props.initialClient?.version,
      client: setClient,
      error: (e) => setError(errorText(e, t) || t.error.network),
      account: setAccount,
      guard: setGuard,
      labels: setKnownTags,
      rights: (me) => {
        setMayEdit(canEditNotes(me));
        setOwnOnly(me.role === 'staff' && !me.permissions.viewClientHistory);
      },
    });
    return () => {
      mounted.current = false;
      cancel();
      verification.cancel();
    };
  }, [reads, salon.role, id, props.initialClient?.version, t, verification]);

  // A banner retry only reconciles the server state. Never replay a write.
  function verify<T>(read: (signal: AbortSignal) => Promise<T>, apply: (fresh: T) => void) {
    return verification.request(read, () => verification.run(read, apply));
  }

  // Android "back" closes the card instead of the app.
  useEffect(() => {
    if (photosOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, photosOpen]);

  function startEditing(current: CustomerDetail) {
    setNoteError('');
    setNote(current.note ?? '');
    setTags((current.tags ?? []).join(', '));
    setInfo('');
    setEditing(true);
  }

  // Lock synchronously: two presses can arrive before React renders the disabled button.
  function beginSave(write = true) {
    if (saving.current) return false;
    verification.cancel();
    if (write) props.onWrite?.();
    saving.current = true;
    setBusy(true);
    setInfo('');
    return true;
  }
  function finishSave() {
    saving.current = false;
    if (mounted.current) setBusy(false);
  }

  async function update(
    write: () => Promise<CustomerDetail>,
    matches: (fresh: CustomerDetail) => boolean,
    onConflict?: (fresh: CustomerDetail) => void,
  ) {
    try {
      const saved = await write();
      if (mounted.current) setClient(checkedCustomer(saved, id));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) throw e;
      if (!mounted.current) throw e;
      const fresh = await verify(
        async (signal) => checkedCustomer(await api.customer(salon.orgId, id, signal), id),
        (current) => {
          setClient(current);
          if (!matches(current)) onConflict?.(current);
        },
      );
      if (!mounted.current) throw e;
      setClient(fresh);
      if (!matches(fresh)) {
        onConflict?.(fresh);
        throw e;
      }
    }
  }

  function saveError(e: unknown) {
    return e instanceof ApiError && e.code === 'VERSION_CONFLICT'
      ? c.conflict
      : errorText(e, t) || t.error.network;
  }

  async function save() {
    if (!client || !beginSave()) return;
    setNoteError('');
    try {
      const text = note.trim() || null;
      const labels = parseTags(tags);
      await update(
        () => api.updateCustomerNotes(salon.orgId, id, client.version, text, labels),
        (fresh) =>
          fresh.note === text &&
          fresh.tags?.length === labels.length &&
          labels.every((tag) => fresh.tags?.includes(tag)),
      );
      if (!mounted.current) return;
      setEditing(false);
      setInfo(c.saved);
    } catch (e) {
      if (!mounted.current) return;
      setNoteError(saveError(e));
    } finally {
      finishSave();
    }
  }

  async function saveBirthday(remove = false) {
    if (!client || !birthdayEdit) return;
    const birthday = remove ? null : parseBirthday(birthdayEdit.day, birthdayEdit.month);
    if (birthday === undefined) {
      setBirthdayProblem(parseBirthday('1', birthdayEdit.month) === undefined ? 'month' : 'day');
      return;
    }
    if (!beginSave()) return;
    setBirthdayProblem(null);
    setBirthdayError('');
    try {
      await update(
        () => api.updateCustomerBirthday(salon.orgId, id, client.version, birthday),
        (fresh) => fresh.birthday === birthday,
      );
      if (!mounted.current) return;
      setBirthdayEdit(null);
      setInfo(c.birthdaySaved);
    } catch (e) {
      if (!mounted.current) return;
      setBirthdayError(saveError(e));
    } finally {
      finishSave();
    }
  }

  async function saveContacts() {
    if (!client || !contacts || saving.current) return;
    setContactsError('');
    const checked = contactsChange(client, contacts, dialForTimeZone(props.timeZone));
    if (!checked.ok) return setContactsProblem(checked.problem);
    setContactsProblem(null);
    setDuplicate(null);
    if (!checked.change) {
      setContacts(null);
      setInfo(t.clientCard.nothing);
      return;
    }
    if (!beginSave()) return;
    const change = checked.change;
    try {
      await update(
        () => api.updateCustomerContacts(salon.orgId, id, client.version, change),
        (fresh) =>
          Object.entries(change).every(
            ([key, value]) => fresh[key as keyof typeof change] === value,
          ),
        // Preserve the typed changes without reverting other fields updated by a colleague.
        (fresh) => {
          const draft = contactsForm(fresh);
          for (const key of Object.keys(change) as (keyof typeof change)[]) {
            Object.assign(draft, { [key]: contacts[key] });
          }
          setContacts(draft);
        },
      );
      if (!mounted.current) return;
      setContacts(null);
      setInfo(t.clientCard.saved);
    } catch (e) {
      if (!mounted.current) return;
      const conflict = existingClient(e);
      const problem = contactFieldProblem(e);
      if (conflict) {
        setDuplicate(conflict);
      } else if (problem) {
        setContactsProblem(problem);
      } else {
        setContactsError(saveError(e));
      }
    } finally {
      finishSave();
    }
  }

  async function downloadData() {
    if (!client || !beginSave(false)) return;
    setDownloading(true);
    const p = t.clientPrivacy;
    setPrivacyNote(null);
    try {
      const data = await api.exportCustomer(salon.orgId, client.id);
      const result = await shareExport(client.id, data, csvTools('application/json'));
      if (result === 'failed') setPrivacyNote({ text: p.failed, bad: true });
      else if (result !== 'cancelled') {
        setPrivacyNote({ text: result === 'shared' ? p.shared : p.downloaded, bad: false });
      }
    } catch (e) {
      setPrivacyNote({ text: eraseErrorText(e, t) ?? saveError(e), bad: true });
    } finally {
      setDownloading(false);
      finishSave();
    }
  }

  async function eraseData() {
    if (!client || !erasing || !beginSave()) return;
    setPrivacyNote(null);
    try {
      const result = await api.anonymizeCustomer(salon.orgId, id, client.version);
      clearClientDrafts();
      notifyErased();
      if (!mounted.current) return;
      setClient(null);
      setError('');
      setInfo(fill(t.clientPrivacy.erased, { n: String(result.visitsKept) }));
      setLoadAttempt((attempt) => attempt + 1);
    } catch (e) {
      if (!mounted.current) return;
      setPrivacyNote({ text: eraseErrorText(e, t) ?? saveError(e), bad: true });
      const stale =
        e instanceof ApiError &&
        (e.code === 'VERSION_CONFLICT' || e.code === 'CUSTOMER_ANONYMIZED');
      if (!(e instanceof OfflineError) && !stale) return;
      function reconcile(fresh: CustomerDetail) {
        setClient(fresh);
        if (!fresh.anonymizedAt) return;
        // The card shows the verified erasure date. Only the POST knows the visit count.
        clearClientDrafts();
        setError('');
        setPrivacyNote(null);
      }
      try {
        const fresh = await verify((signal) => api.customer(salon.orgId, id, signal), reconcile);
        if (mounted.current) reconcile(fresh);
      } catch (readError) {
        if (!mounted.current) return;
        setPrivacyNote({ text: saveError(readError), bad: true });
      }
    } finally {
      if (mounted.current) setErasing(false);
      finishSave();
    }
  }

  async function updateGuard(
    write: () => Promise<GuardedClient>,
    matches: (fresh: GuardedClient) => boolean,
    reportOffline: () => void,
  ) {
    try {
      const saved = await write();
      if (mounted.current) setGuard(saved);
    } catch (e) {
      if (!mounted.current || !(e instanceof OfflineError)) throw e;
      reportOffline();
      const fresh = await verify(
        (signal) => api.guardClient(salon.orgId, salon.locationId, id, signal),
        setGuard,
      );
      if (!mounted.current) throw e;
      setGuard(fresh);
      if (!matches(fresh)) throw e;
    }
  }

  const back = <Button kind="link" label={c.back} onPress={onBack} />;
  async function saveRule(rule: GuardedClient['rule']) {
    if (!guard || busy) return;
    if (rule === guard.rule) {
      setRuleOpen(false);
      return;
    }
    if (!beginSave()) return;
    setRuleFeedback(null);
    try {
      await updateGuard(
        () => api.updateClientRule(salon.orgId, salon.locationId, id, rule),
        (fresh) => fresh.rule === rule,
        () => setRuleFeedback({ text: t.error.network, bad: true }),
      );
      if (!mounted.current) return;
      setRuleFeedback({ text: c.guard.ruleSaved, bad: false });
      setRuleOpen(false);
    } catch (e) {
      if (!mounted.current) return;
      setRuleFeedback({ text: saveError(e), bad: true });
    } finally {
      finishSave();
    }
  }

  async function releaseGuard() {
    if (!guard?.flagged || !releasing || !beginSave()) return;
    setReleaseError('');
    try {
      await updateGuard(
        () => api.releaseGuard(salon.orgId, salon.locationId, id, releaseNote),
        (fresh) => fresh.flagged === false,
        () => setReleaseError(t.error.network),
      );
      if (!mounted.current) return;
      setReleaseError('');
      setReleasing(false);
      setReleaseNote('');
      setInfo(c.guard.released);
    } catch (e) {
      if (!mounted.current) return;
      setReleaseError(saveError(e));
    } finally {
      finishSave();
    }
  }

  if (!client) {
    return (
      <View style={styles.screen}>
        <View style={styles.row}>{back}</View>
        {/* Unmounting the heading would end the network scope and discard the banner retry. */}
        {loadAttempt === 0 && props.initialClient?.name ? (
          <Heading>{props.initialClient?.name}</Heading>
        ) : null}
        {info ? (
          <Text accessibilityLiveRegion="polite" style={styles.info}>
            {info}
          </Text>
        ) : null}
        {error && retryRead && error === t.error.network ? null : error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              kind="secondary"
              label={t.day.refresh}
              onPress={() => retryDetail.current?.()}
            />
          </>
        ) : (
          <LoadingCards label={t.loading} />
        )}
      </View>
    );
  }

  if (photosOpen && !client.anonymizedAt) {
    const { onBookAgain } = props;
    return (
      <ClientPhotos
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        timeZone={props.timeZone}
        client={client}
        onBack={() => setPhotosOpen(false)}
        onRepeat={
          onBookAgain
            ? (visit) => onBookAgain(presetForClient(visit, client, todayIn(props.timeZone)))
            : undefined
        }
      />
    );
  }

  const notesVisible = client.note !== null || client.tags !== null;

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.row}>{back}</View>
      {salon.role !== 'staff' &&
      client.phone &&
      !client.anonymizedAt &&
      !contacts &&
      !editing &&
      !busy ? (
        <MergeCards
          key={client.version}
          api={api}
          orgId={salon.orgId}
          id={id}
          locale={props.locale}
          t={t}
          onMerged={() => {
            clearClientDrafts();
            props.onWrite?.();
            props.onMerged?.();
            onBack();
          }}
        />
      ) : null}
      <Card>
        <View style={[styles.identity, stacked && styles.stacked]}>
          <View style={styles.avatar}>
            <Text onLayout={measure} style={styles.initials}>
              {clientInitials(client.name)}
            </Text>
          </View>
          <View style={[styles.identityText, stacked && styles.fullDetails]}>
            <Heading>{client.name}</Heading>
            {client.summary.lastVisitAt && (
              <Text style={styles.small}>
                {c.sortRecent}: {dateIn(client.summary.lastVisitAt, props.timeZone, props.locale)}
              </Text>
            )}
          </View>
        </View>
        <View style={styles.chips}>
          <Text style={styles.chip}>
            {fill(c.completed, {
              count: String(completedCount(client.visits, salon.locationId)),
            })}
          </Text>
          {/* Task 98: the server's summary over every visit the user may see. */}
          {client.summary.rhythmDays ? (
            <Text style={styles.chip}>
              {fill(c.rhythm, { days: String(client.summary.rhythmDays) })}
            </Text>
          ) : null}
          {/* Task 261: what and with whom the client books most often. */}
          {client.summary.favoriteService ? (
            <Text style={styles.chip}>
              {fill(c.favoriteService, {
                name: client.summary.favoriteService.name,
                n: String(client.summary.favoriteService.visits),
              })}
            </Text>
          ) : null}
          {client.summary.favoriteStaff ? (
            <Text style={styles.chip}>
              {fill(c.favoriteStaff, {
                name: client.summary.favoriteStaff.name,
                n: String(client.summary.favoriteStaff.visits),
              })}
            </Text>
          ) : null}
          {client.summary.noShow > 0 ? (
            <Text style={[styles.chip, styles.chipBad]}>
              {fill(c.noShows, { count: String(client.summary.noShow) })}
            </Text>
          ) : null}
          {client.summary.cancelledByClient > 0 ? (
            <Text style={styles.chip}>
              {fill(c.cancelledByClient, { count: String(client.summary.cancelledByClient) })}
            </Text>
          ) : null}
          {client.summary.paid && client.summary.paid.length > 0 ? (
            <Text style={styles.chip}>
              {fill(c.paid, {
                amount: client.summary.paid
                  .map((p) => formatPrice(p.amountGrosze, p.currency, props.locale))
                  .join(' + '),
              })}
            </Text>
          ) : null}
          {/* Task 286: what one paid visit brings on average (per currency). */}
          {client.summary.paid && client.summary.paid.some((p) => p.visits > 0) ? (
            <Text style={styles.chip}>
              {fill(c.average, {
                amount: client.summary.paid
                  .filter((p) => p.visits > 0)
                  .map((p) =>
                    formatPrice(Math.round(p.amountGrosze / p.visits), p.currency, props.locale),
                  )
                  .join(' + '),
              })}
            </Text>
          ) : null}
          {/* Task 288: tips the client left (not part of the revenue). */}
          {client.summary.tips && client.summary.tips.length > 0 ? (
            <Text style={styles.chip}>
              {fill(c.tips, {
                amount: client.summary.tips
                  .map((p) => formatPrice(p.amountGrosze, p.currency, props.locale))
                  .join(' + '),
              })}
            </Text>
          ) : null}
          {/* Task 308: what the client saved — coupons, the tier discount and happy hours. */}
          {client.summary.discounts && client.summary.discounts.length > 0 ? (
            <Text style={styles.chip}>
              {fill(c.discounts, {
                amount: client.summary.discounts
                  .map((p) => formatPrice(p.amountGrosze, p.currency, props.locale))
                  .join(' + '),
              })}
            </Text>
          ) : null}
          {/* Task 291: how the client usually pays. */}
          {client.summary.usualPayment ? (
            <Text style={styles.chip}>
              {fill(c.usualPayment, {
                method: t.visit.paymentMethods[client.summary.usualPayment.method],
              })}
            </Text>
          ) : null}
          {/* Task 302: how the client rated the visits. */}
          {client.summary.ratings ? (
            <Text style={styles.chip}>
              {fill(c.ratings, {
                stars: starsText(client.summary.ratings.average, props.locale),
                n: String(client.summary.ratings.reviews),
              })}
            </Text>
          ) : null}
          {(client.tags ?? []).map((tag) => (
            <Text key={tag} style={[styles.chip, styles.tag]}>
              {tag}
            </Text>
          ))}
        </View>
      </Card>

      {error ? <ErrorText>{error}</ErrorText> : null}
      {info ? (
        <Text accessibilityLiveRegion="polite" style={styles.info}>
          {info}
        </Text>
      ) : null}
      {salon.role === 'owner' && client.anonymizedAt ? (
        <Text style={styles.muted}>
          {fill(t.clientPrivacy.anonymized, {
            date: dateIn(client.anonymizedAt, props.timeZone, props.locale),
          })}
        </Text>
      ) : null}

      <Card>
        <Text style={styles.label}>{c.contacts}</Text>
        {client.phone ? (
          <View style={styles.row}>
            <Button
              kind="secondary"
              label={`${t.visit.call} ${usPhone(client.phone)}`}
              onPress={() => void Linking.openURL(`tel:${client.phone}`)}
            />
            <Button
              kind="secondary"
              label={t.visit.sms}
              onPress={() => void Linking.openURL(`sms:${client.phone}`)}
            />
          </View>
        ) : null}
        {client.email ? <Text style={styles.value}>{client.email}</Text> : null}
        {client.birthday ? (
          <Text style={styles.value}>
            🎂 {c.birthday}:{' '}
            {birthdayText(client.birthday, props.locale, c.birthdayToday, props.timeZone)}
          </Text>
        ) : null}
        {/* Task 241: owners and managers who see the contacts write the birthday down here. */}
        {salon.role !== 'staff' && client.phone !== null && !client.anonymizedAt ? (
          birthdayEdit ? (
            <View style={styles.form}>
              {(['day', 'month'] as const).map((field) => {
                const label = field === 'day' ? c.birthdayDay : c.birthdayMonth;
                return (
                  <View key={field} style={{ gap: 4 }}>
                    <Text style={styles.small}>{label}</Text>
                    <FormField
                      error={birthdayProblem === field ? c.birthdayInvalid : undefined}
                      accessibilityLabel={label}
                      value={birthdayEdit[field]}
                      editable={!busy}
                      onChangeText={(value) => {
                        setBirthdayProblem(null);
                        setBirthdayEdit({ ...birthdayEdit, [field]: value });
                      }}
                      keyboardType="number-pad"
                      maxLength={2}
                      style={styles.input}
                    />
                  </View>
                );
              })}
              {birthdayError ? <ErrorText>{birthdayError}</ErrorText> : null}
              <View style={styles.row}>
                <Button label={c.save} busy={busy} onPress={() => saveBirthday()} />
                {client.birthday ? (
                  <Button
                    kind="secondary"
                    label={c.birthdayRemove}
                    disabled={busy}
                    onPress={() => saveBirthday(true)}
                  />
                ) : null}
                <Button
                  kind="secondary"
                  label={c.cancel}
                  disabled={busy}
                  onPress={() => {
                    setBirthdayProblem(null);
                    setBirthdayEdit(null);
                  }}
                />
              </View>
            </View>
          ) : (
            <View style={styles.row}>
              <Button
                kind="link"
                label={`🎂 ${client.birthday ? c.birthdayChange : c.birthdayAdd}`}
                onPress={() => {
                  setInfo('');
                  setBirthdayError('');
                  setBirthdayEdit(
                    client.birthday
                      ? {
                          day: String(Number(client.birthday.slice(3))),
                          month: String(Number(client.birthday.slice(0, 2))),
                        }
                      : { day: '', month: '' },
                  );
                }}
              />
            </View>
          )
        ) : null}
        {client.phone === null && !client.email && salon.role === 'staff' ? (
          <Text style={styles.muted}>{c.contactsHidden}</Text>
        ) : null}
        {/* Task 333: owners and managers change the name, phone, email and language. */}
        {salon.role !== 'staff' && !client.anonymizedAt ? (
          contacts ? (
            <View style={styles.form}>
              <ClientContactsFields
                t={t}
                form={contacts}
                disabled={busy}
                onChange={changeContacts}
                duplicate={duplicate ?? undefined}
                problem={contactsProblem}
                timeZone={props.timeZone}
              />
              {contactsError ? <ErrorText>{contactsError}</ErrorText> : null}
              <View style={styles.row}>
                <Button label={t.clientCard.saveEdit} busy={busy} onPress={() => saveContacts()} />
                <Button
                  kind="secondary"
                  label={c.cancel}
                  disabled={busy}
                  onPress={() => {
                    setContacts(null);
                    setContactsProblem(null);
                  }}
                />
              </View>
            </View>
          ) : (
            <View style={styles.row}>
              <Button
                kind="link"
                label={t.clientCard.edit}
                onPress={() => {
                  setInfo('');
                  setDuplicate(null);
                  setContactsError('');
                  setContacts(contactsForm(client));
                }}
              />
            </View>
          )
        ) : null}
        {client.marketingConsent !== null ? (
          <Text style={styles.muted}>
            {c.marketing}: {client.marketingConsent ? c.yes : c.no}
          </Text>
        ) : null}
      </Card>
      <Card>
        <Text style={styles.label}>{c.note}</Text>
        {!notesVisible ? (
          <Text style={styles.muted}>{c.notesHidden}</Text>
        ) : editing && !client.anonymizedAt ? (
          <View style={styles.form}>
            <TextInput
              accessibilityLabel={c.note}
              editable={!busy}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={Math.max(1000, client?.note?.length ?? 0)}
              style={[styles.input, styles.noteInput]}
            />
            <Text style={styles.small}>{c.tags}</Text>
            <TextInput
              accessibilityLabel={c.tags}
              placeholder={c.tagsHint}
              placeholderTextColor={colors.placeholder}
              editable={!busy}
              value={tags}
              onChangeText={setTags}
              autoCapitalize="none"
              style={styles.input}
            />
            {suggestTags(tags, knownTags).length > 0 ? (
              <View style={styles.row}>
                {suggestTags(tags, knownTags).map((tag) => (
                  <Pressable
                    key={tag}
                    accessibilityRole="button"
                    accessibilityLabel={`${c.addTag} ${tag}`}
                    disabled={busy}
                    onPress={() => setTags(addTag(tags, tag))}
                    style={styles.tagChip}
                  >
                    <Text style={styles.tagChipText}>+ {tag}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {noteError ? <ErrorText>{noteError}</ErrorText> : null}
            <View style={styles.row}>
              <Button label={c.save} busy={busy} onPress={() => save()} />
              <Button
                kind="secondary"
                label={c.cancel}
                disabled={busy}
                onPress={() => setEditing(false)}
              />
            </View>
          </View>
        ) : (
          <>
            <Text style={client.note ? styles.value : styles.muted}>{client.note ?? c.noNote}</Text>
            {mayEdit && !client.anonymizedAt ? (
              <View style={styles.row}>
                <Button label={c.edit} onPress={() => startEditing(client)} />
              </View>
            ) : null}
          </>
        )}
      </Card>

      {client.anonymizedAt ? null : (
        <Button
          kind="secondary"
          label={finishWords[props.locale].photos}
          onPress={() => setPhotosOpen(true)}
        />
      )}

      {account || guard || (salon.role === 'owner' && !client.anonymizedAt) ? (
        <Disclosure label={t.navigation.more}>
          {account ? (
            <ClientBonusSection
              key={salon.orgId + '.' + id}
              api={api}
              t={t}
              locale={props.locale}
              salon={salon}
              customerId={id}
              timeZone={props.timeZone}
              account={account}
              onAccount={setAccount}
              readProgram={reads.program}
              onWrite={props.onWrite}
            />
          ) : null}

          {guard ? (
            <Card>
              <Text style={styles.label}>{c.guard.title}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={c.guard.rulesTitle}
                accessibilityValue={{ text: c.guard.rules[guard.rule] }}
                aria-describedby={currentRuleId}
                accessibilityState={{ expanded: ruleOpen }}
                aria-expanded={ruleOpen}
                disabled={busy}
                onPress={() => {
                  setRuleOpen(!ruleOpen);
                  setRuleFeedback(null);
                }}
                style={styles.ruleOption}
              >
                <Text style={styles.label}>
                  {c.guard.rulesTitle} {ruleOpen ? '▾' : '▸'}
                </Text>
                <Text nativeID={currentRuleId} style={styles.muted}>
                  {c.guard.rules[guard.rule]}
                </Text>
              </Pressable>
              {ruleOpen ? (
                <View role="radiogroup" accessibilityLabel={c.guard.rulesTitle}>
                  {(Object.keys(c.guard.rules) as GuardedClient['rule'][]).map((rule) => (
                    <Pressable
                      key={rule}
                      accessibilityRole="radio"
                      accessibilityLabel={c.guard.rules[rule]}
                      accessibilityState={{ checked: guard.rule === rule }}
                      aria-checked={guard.rule === rule}
                      disabled={busy}
                      onPress={() => void saveRule(rule)}
                      style={styles.ruleOption}
                    >
                      <Text style={styles.value}>
                        {guard.rule === rule ? '◉' : '○'} {c.guard.rules[rule]}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {ruleFeedback?.bad ? <ErrorText>{ruleFeedback.text}</ErrorText> : null}
              {ruleFeedback && !ruleFeedback.bad ? (
                <Text style={styles.muted} accessibilityRole="alert">
                  {ruleFeedback.text}
                </Text>
              ) : null}
              {guard.flagged ? (
                <>
                  <Text style={styles.value}>{c.guard.marked}</Text>
                  <Text style={styles.small}>
                    {[
                      guard.reasons.includes('changes') &&
                        fill(c.guard.reasonChanges, { n: String(guard.changes) }),
                      guard.reasons.includes('late_cancel') &&
                        fill(c.guard.reasonLate, { n: String(guard.lateCancellations) }),
                      guard.reasons.includes('no_shows') &&
                        fill(c.guard.reasonNoShows, { n: String(guard.noShows) }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {guard.noShowAmountGrosze > 0 ? (
                    <Text style={styles.value}>
                      {fill(c.guard.owes, {
                        sum: formatPrice(guard.noShowAmountGrosze, guard.currency, props.locale),
                      })}
                    </Text>
                  ) : null}
                  {releasing ? (
                    <View style={styles.form}>
                      <Text style={styles.muted}>{c.guard.releaseAsk}</Text>
                      <TextInput
                        accessibilityLabel={fill(c.guard.note, {
                          currency: currencySign(guard.currency),
                        })}
                        placeholder={fill(c.guard.note, { currency: currencySign(guard.currency) })}
                        editable={!busy}
                        value={releaseNote}
                        maxLength={300}
                        onChangeText={setReleaseNote}
                        style={styles.input}
                      />
                      {releaseError ? <ErrorText>{releaseError}</ErrorText> : null}
                      <View style={styles.row}>
                        <Button
                          label={c.guard.releaseYes}
                          busy={busy}
                          onPress={() => releaseGuard()}
                        />
                        <Button
                          kind="secondary"
                          disabled={busy}
                          label={c.guard.no}
                          onPress={() => setReleasing(false)}
                        />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.row}>
                      <Button
                        kind="secondary"
                        label={c.guard.release}
                        onPress={() => {
                          setInfo('');
                          setReleaseError('');
                          setReleasing(true);
                        }}
                      />
                    </View>
                  )}
                </>
              ) : (
                <Text style={styles.muted}>{guard.enabled ? c.guard.notMarked : c.guard.off}</Text>
              )}
              {guard.history.slice(0, 5).map((h, i) => (
                <Text key={i} style={styles.small}>
                  {dateIn(h.at, props.timeZone, props.locale)} · {c.guard.history[h.type]}
                  {h.late ? ` · ${c.guard.late}` : ''}
                  {h.note ? ` · ${h.note}` : ''}
                </Text>
              ))}
            </Card>
          ) : null}

          {/* Task 334: the client's GDPR requests — the salon owner only (the server checks too). */}
          {salon.role === 'owner' && !client.anonymizedAt ? (
            <Card>
              <Text style={styles.label}>{t.clientPrivacy.title}</Text>
              <Text style={styles.small}>{t.clientPrivacy.hint}</Text>
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  label={t.clientPrivacy.download}
                  disabled={busy}
                  onPress={() => downloadData()}
                />
              </View>
              {erasing ? (
                <View style={styles.form}>
                  <Text style={styles.value}>{t.clientPrivacy.confirm}</Text>
                  <View style={styles.row}>
                    <Button label={t.clientPrivacy.yes} busy={busy} onPress={() => eraseData()} />
                    <Button
                      kind="secondary"
                      label={t.clientPrivacy.no}
                      disabled={busy}
                      onPress={() => setErasing(false)}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.row}>
                  <Button
                    kind="link"
                    label={t.clientPrivacy.erase}
                    disabled={busy}
                    onPress={() => {
                      setPrivacyNote(null);
                      setErasing(true);
                    }}
                  />
                </View>
              )}
              {downloading && retryRead ? <ErrorText>{t.error.network}</ErrorText> : null}
              {privacyNote ? (
                privacyNote.bad ? (
                  <ErrorText>{privacyNote.text}</ErrorText>
                ) : (
                  <Text style={styles.info}>{privacyNote.text}</Text>
                )
              ) : null}
            </Card>
          ) : null}
        </Disclosure>
      ) : null}

      {ownOnly ? <Text style={styles.muted}>{c.ownOnly}</Text> : null}
      <ClientHistory
        key={client.id}
        visits={client.visits}
        products={client.products}
        locationId={salon.locationId}
        timeZone={props.timeZone}
        locale={props.locale}
        t={t}
      />
    </ScrollView>
  );
}

const PAGE_SIZE = 20;
type Purchase = CustomerDetail['products']['purchases'][number];

function purchaseName(p: Purchase, t: Dictionary) {
  return p.quantity > 1
    ? fill(t.clients.productsRow, { name: p.name, n: String(p.quantity) })
    : p.name;
}

function HistoryPage<T>({
  rows,
  title,
  more,
  renderRow,
}: {
  rows: T[];
  title: string;
  more: string;
  renderRow: (row: T, index: number) => React.ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <Card>
      {rows.slice(0, limit).map(renderRow)}
      {rows.length > limit && (
        <Button
          kind="link"
          label={more}
          a11yLabel={more + ': ' + title}
          onPress={() => setLimit((n) => n + PAGE_SIZE)}
        />
      )}
    </Card>
  );
}

export const ClientHistory = memo(function ClientHistory({
  visits,
  products,
  locationId,
  timeZone,
  locale,
  t,
}: {
  visits: ClientVisit[];
  products: CustomerDetail['products'];
  locationId: string;
  timeZone: string;
  locale: Locale;
  t: Dictionary;
}) {
  const { upcoming, past } = useMemo(() => splitVisits(visits, locationId), [visits, locationId]);
  const c = t.clients;
  const [expanded, setExpanded] = useState<string | null>(null);
  const byVisit = useMemo(() => {
    const groups = new Map<string, Purchase[]>();
    for (const purchase of products.purchases) {
      // Bought over the counter, not at a visit.
      if (!purchase.appointmentId) continue;
      const group = groups.get(purchase.appointmentId);
      if (group) group.push(purchase);
      else groups.set(purchase.appointmentId, [purchase]);
    }
    return groups;
  }, [products.purchases]);
  const visitRow = (visit: ClientVisit) => (
    <VisitRow
      key={visit.id}
      visit={visit}
      purchases={byVisit.get(visit.id)}
      open={expanded === visit.id}
      onExpand={setExpanded}
      timeZone={timeZone}
      locale={locale}
      t={t}
    />
  );
  const total = productsTotal(products, locale);
  const productTitle = fill(c.productsTitle, { amount: total.amount });
  return (
    <>
      {upcoming.length > 0 && (
        <>
          <Text style={styles.section}>{c.upcoming}</Text>
          <HistoryPage
            rows={upcoming}
            title={c.upcoming}
            more={t.navigation.more}
            renderRow={visitRow}
          />
        </>
      )}
      <Text style={styles.section}>{c.history}</Text>
      {past.length === 0 ? (
        <Text style={styles.muted}>{c.noVisits}</Text>
      ) : (
        <HistoryPage rows={past} title={c.history} more={t.navigation.more} renderRow={visitRow} />
      )}
      {products.purchases.length > 0 && (
        <>
          <Text style={styles.section} testID="client-products">
            {productTitle}
          </Text>
          <HistoryPage
            rows={products.purchases}
            title={productTitle}
            more={t.navigation.more}
            renderRow={(p, i) => (
              <PurchaseRow
                key={`${p.appointmentId}-${i}`}
                p={p}
                t={t}
                locale={locale}
                timeZone={timeZone}
              />
            )}
          />
          <Text style={styles.small}>{fill(c.productsHint, { n: String(total.pieces) })}</Text>
        </>
      )}
    </>
  );
});

type HistoryFormat = { timeZone: string; locale: Locale; t: Dictionary };
const PurchaseRow = memo(function PurchaseRow({
  p,
  t,
  locale,
  timeZone,
}: HistoryFormat & { p: Purchase }) {
  return (
    <View style={styles.visit}>
      <View style={styles.visitTop}>
        <Text style={styles.value}>{purchaseName(p, t)}</Text>
        <Text style={styles.muted}>{formatPrice(p.totalGrosze, p.currency, locale)}</Text>
      </View>
      <Text style={styles.muted}>{visitWhen(p.start, timeZone, locale)}</Text>
    </View>
  );
});
const VisitRow = memo(function VisitRow({
  visit,
  purchases,
  open,
  onExpand,
  timeZone,
  locale,
  t,
}: HistoryFormat & {
  visit: ClientVisit;
  purchases: Purchase[] | undefined;
  open: boolean;
  onExpand: (id: string | null) => void;
}) {
  const c = t.clients;
  const when = visitWhen(visit.start, timeZone, locale);

  const summary = (
    <>
      <View style={styles.visitTop}>
        <Text style={styles.value}>{when}</Text>
        <Text style={[styles.chip, visit.status === 'no_show' && styles.chipBad]}>
          {c.status[visit.status]}
        </Text>
      </View>
      <Text style={styles.muted}>
        {visit.serviceName} · {visit.staffName}
      </Text>
    </>
  );
  if (!purchases) return <View style={styles.visit}>{summary}</View>;

  return (
    <View style={styles.visit}>
      <Pressable
        accessibilityRole="button"
        aria-expanded={open}
        accessibilityLabel={[
          when,
          visit.serviceName,
          visit.staffName,
          c.status[visit.status],
          t.navigation.products,
        ].join(' · ')}
        onPress={() => onExpand(open ? null : visit.id)}
      >
        {summary}
        <Text style={styles.small}>
          {t.navigation.products} {open ? '▾' : '▸'}
        </Text>
      </Pressable>
      {open &&
        purchases.map((p, i) => (
          <Text style={styles.muted} key={i}>
            {purchaseName(p, t)} · {formatPrice(p.totalGrosze, p.currency, locale)}
          </Text>
        ))}
    </View>
  );
});
const styles = themedStyles(() => ({
  ruleOption: { minHeight: 44, paddingVertical: 7, justifyContent: 'center', gap: 3 },
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 12 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  fullDetails: { flex: 0, alignSelf: 'stretch' },
  identityText: { flex: 1, minWidth: 0, gap: 4 },
  avatar: {
    minWidth: 56,
    minHeight: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  initials: { fontSize: 20, fontWeight: '700', color: colors.onAccent },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  tagChip: {
    ...chipStyles.button,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  tagChipText: { ...chipStyles.label, color: colors.ink, fontSize: 14 },
  chips: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  chip: {
    maxWidth: '100%',
    textAlign: 'center',
    fontSize: 12,
    color: colors.ink,
    backgroundColor: colors.soft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  tag: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.accent },
  chipBad: { backgroundColor: colors.visitCancelled, color: colors.danger },
  label: { marginTop: 8, fontSize: 17, fontWeight: '700', color: colors.ink },
  section: { marginTop: 8, fontSize: 19, fontWeight: '700', color: colors.ink },
  value: { fontSize: 17, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  info: { color: colors.success, fontSize: 15 },
  form: { gap: 8 },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  noteInput: { minHeight: 90, textAlignVertical: 'top' },
  visit: {
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    gap: 2,
  },
  visitTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
}));
