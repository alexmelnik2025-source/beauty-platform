import { listGap } from '../listGap';
import { useTabPage } from '../tabPage';
import { FormScrollView } from '../FormScrollView';
import { useFormDraft } from '../formDrafts';
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Platform, FlatList, Text, TextInput, View } from 'react-native';
import type {
  BusinessApi,
  ClientFilters,
  ClientSort,
  CustomerList,
  CustomerSegments,
  CustomerTags,
  Locale,
} from '../api';
import {
  ClientRead,
  appendClients,
  birthdayText,
  clientInitials,
  clientSearchText,
  dateIn,
} from '../clients';
import {
  contactFieldProblem,
  emptyContacts,
  existingClient,
  newCustomerBody,
  type ContactsForm,
  type NewCustomer,
} from '../clientContacts';
import type { ClientProblem } from '../newVisit';
import { dialForTimeZone, usPhone } from '../phone';
import { OfflineError } from '../network';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { shareCsv } from '../share';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { ClientFiltersSheet, FilterChip } from './ClientFiltersSheet';
import { ClientContactsFields, useClientLayout } from './ClientContactsFields';
import { clientReads, ClientScreen, useClientReadRetry } from './ClientScreen';
import { csvTools } from './csvTools';
import type { NewVisitPreset } from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const PAGE = 50;

function hasClientId(client: { id: string }) {
  return typeof client?.id === 'string' && client.id.trim().length > 0;
}

function checkedPage(page: CustomerList) {
  if (
    !Array.isArray(page) ||
    !page.every(
      (client) =>
        hasClientId(client) &&
        typeof client.name === 'string' &&
        client.name.trim() &&
        (client.tags == null ||
          (Array.isArray(client.tags) && client.tags.every((tag) => typeof tag === 'string'))),
    )
  )
    throw new Error('Invalid client page');
  return page;
}

/** Task 140: "who hasn't been for a while" — 0 = everyone. */
const INACTIVE = [0, 30, 60, 90, 180] as const;
/** Task 280: the orders of the list (283: `paid` — who paid the most; owner and managers only). */
const SORTS = ['name', 'recent', 'visits', 'next', 'paid'] as const satisfies readonly ClientSort[];

/** Task 273: " · 3" after a quick filter's name — how many clients it would show. */
function segmentCount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? ` · ${value}`
    : '';
}

export function clientPageHint(template: string, count: number, hasMore: boolean, search: string) {
  return hasMore && !search ? fill(template, { count: String(count) }) : '';
}

/** A combined filter cannot tell us whether any one segment is empty. */
export function emptyClients(c: Dictionary['clients'], filters: ClientFilters) {
  if (filters.search) return { message: c.none, hint: c.searchHint };
  const segments = [
    filters.birthdayDays && c.birthdaysNone,
    filters.newDays && c.newcomersNone,
    filters.overdue && c.overdueNone,
    filters.noShows && c.missedNone,
    filters.once && c.onceNone,
    filters.consented && c.consentedNone,
    filters.inactiveDays && c.inactiveNone,
    filters.tag && c.none,
  ].filter((line): line is string => !!line);
  return {
    message: segments.length === 1 ? segments[0]! : c.none,
    hint: segments.length ? c.filtersHint : c.emptyHint,
  };
}

/** Owner or manager: the salon's clients, search by name, phone, email or tag → the client card. */
export function ClientsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  /** Task 249: open with "Nowi (30 dni)" on (from the report). */
  newcomers?: boolean;
  /** Task 263: open with "Pora wrócić" on (from the report). */
  overdue?: boolean;
  /** Task 265: open with "Nie przyszli" on (from the report). */
  noShows?: boolean;
  /** Task 271: open with "Byli tylko raz" on (from the report). */
  once?: boolean;
  onBack: () => void;
  /** N11: "Powtórz" on the photos of a client. */
  onBookAgain?: (preset: NewVisitPreset) => void;
}) {
  const { api, t, salon, onBack } = props;
  const c = t.clients;
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [list, setList] = useState<CustomerList | null>(null);
  const [error, setError] = useState('');
  const [pages] = useState(() => new ClientRead());
  const offset = useRef(0);
  const submitted = useRef<string | null>('');
  const pendingSearch = useRef(false);
  const saving = useRef(false);
  const creation = useRef<{ payload: string; key: string; uncertain: Set<string> } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Task 332: the new client being written, what to fix, and a client already there. */
  const [adding, setAdding] = useFormDraft<ContactsForm | null>('clients.adding', null);
  const [formOpen, setFormOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const active = useTabPage(!!openId || formOpen || sheetOpen);
  const dirty = useRef(false);
  const [revision, setRevision] = useState(0);
  const reads = useMemo(
    () => clientReads(api, salon),
    [api, salon.orgId, salon.locationId, salon.role, active, revision],
  );
  const markDirty = useCallback(() => {
    dirty.current = true;
  }, []);
  const freshUntil = useRef(0);
  const [addProblem, setAddProblem] = useState<ClientProblem | null>(null);
  const [exists, setExists] = useState<{ field: 'phone' | 'email'; id: string | null } | null>(
    null,
  );
  const [addError, setAddError] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  /** Shown at the top of the card that opens (a client was just added). */
  const [notice, setNotice] = useState('');
  const [inactiveDays, setInactiveDays] = useState(0);
  // Task 280: A–Z, the latest visit first or the most visits first.
  const [sort, setSort] = useState<ClientSort>('name');
  // Task 224: only clients with this label; '' = everyone.
  const [tag, setTag] = useState('');
  const [tags, setTags] = useState<CustomerTags['tags']>([]);
  // Task 240: only clients with a birthday in the next 7 days.
  const [birthdays, setBirthdays] = useState(false);
  // Task 245: only clients who agreed to the salon messages.
  const [consented, setConsented] = useState(false);
  // Task 248: only clients whose first visit was in the last 30 days, newest first.
  const [newcomers, setNewcomers] = useState(props.newcomers ?? false);
  // Task 262: only regular clients past their usual break with nothing booked.
  const [overdue, setOverdue] = useState(props.overdue ?? false);
  // Task 264: only clients who did not come at least once in the last year.
  const [noShows, setNoShows] = useState(props.noShows ?? false);
  // Task 270: only clients who came once (30–365 days ago) and have nothing booked.
  const [once, setOnce] = useState(props.once ?? false);
  // Task 273: how many clients each quick filter would show (null until loaded or on an error).
  const [segments, setSegments] = useState<CustomerSegments | null>(null);
  // Task 269: the owner downloads all clients as the cabinet's CSV.
  const retryRead = useClientReadRetry();
  const exporting = useRef<symbol | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInfo, setCsvInfo] = useState('');

  // Task 275: the filters of the list on screen — the CSV then holds only these clients.
  const filters: ClientFilters = {
    search: searched,
    inactiveDays,
    tag,
    birthdayDays: birthdays ? 7 : 0,
    consented,
    newDays: newcomers ? 30 : 0,
    overdue,
    noShows,
    once,
  };
  const { message, hint } = emptyClients(c, filters);
  const filtered = Object.values(filters).some(Boolean);

  // Task 280: these filters keep their own order (the newest, the most recently due…).
  const ownOrder = birthdays || newcomers || overdue || noShows || once;
  const order: ClientSort = ownOrder ? 'name' : sort;

  // Task 277: a full page came back — there may be more clients ("Pokaż więcej klientów").
  const [hasMore, setHasMore] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);

  // A late download must not expose contacts after leaving the tab or changing salons.
  useEffect(() => {
    setCsvBusy(false);
    setCsvInfo('');
    return () => {
      exporting.current = null;
    };
  }, [active, api, salon.orgId, salon.role]);

  const downloadCsv = async () => {
    if (exporting.current) return;
    const request = Symbol();
    exporting.current = request;
    setCsvBusy(true);
    setCsvInfo('');
    try {
      const file = await api.clientsCsv(salon.orgId, props.locale, filters);
      if (exporting.current !== request) return;
      const result = await shareCsv(file, csvTools());
      if (exporting.current === request) setCsvInfo(result === 'failed' ? c.csvFailed : '');
    } catch (e) {
      if (exporting.current === request) setCsvInfo(errorText(e, t) || t.error.network);
    } finally {
      if (exporting.current === request) {
        exporting.current = null;
        setCsvBusy(false);
      }
    }
  };

  // First page and pagination share a slot so a new search also cancels
  // any pending page (including its banner retry) from the previous filter.
  const search = useCallback(
    (text: string, previous?: CustomerList) => {
      const term = clientSearchText(text);
      if (pendingSearch.current && submitted.current === term) return;
      const start = previous ? offset.current : 0;
      pages.run(
        (signal) => {
          pendingSearch.current = true;
          freshUntil.current = 0;
          setError('');
          if (previous) setMoreBusy(true);
          else {
            submitted.current = term;
            setSearched(term);
            setList(null);
            setMoreBusy(false);
            setHasMore(false);
          }
          return api
            .customers(
              salon.orgId,
              term,
              PAGE,
              inactiveDays,
              tag,
              birthdays ? 7 : 0,
              consented,
              newcomers ? 30 : 0,
              overdue,
              noShows,
              once,
              start,
              order,
              signal,
            )
            .then(checkedPage);
        },
        (page) => {
          pendingSearch.current = false;
          if (!previous) freshUntil.current = Date.now() + 30_000;
          offset.current = start + page.length;
          setList(appendClients(previous ?? [], page));
          setHasMore(page.length === PAGE);
          setMoreBusy(false);
        },
        (e) => {
          pendingSearch.current = false;
          setMoreBusy(false);
          setError(errorText(e, t) || t.error.network);
        },
      );
    },
    [
      api,
      salon.orgId,
      pages,
      t,
      inactiveDays,
      tag,
      birthdays,
      consented,
      newcomers,
      overdue,
      noShows,
      once,
      order,
    ],
  );

  // A filter change commits the current input even during the debounce window.
  const currentQuery = useEffectEvent(() => query);
  useEffect(() => {
    if (!active) {
      setOpenId(null);
      setFormOpen(false);
      setSheetOpen(false);
      return;
    }
    search(currentQuery());
    return () => {
      pendingSearch.current = false;
      pages.cancel();
    };
  }, [active, revision, pages, search]);

  useEffect(() => {
    const term = clientSearchText(query);
    if (!active || openId || submitted.current === term) return;
    // A previous page can arrive before the debounce timer fires. Allow the
    // cancelled query to run again if the user immediately restores it.
    if (pendingSearch.current) {
      pages.cancel();
      pendingSearch.current = false;
      submitted.current = null;
      setMoreBusy(false);
    }
    const timer = setTimeout(() => {
      if (term !== submitted.current) search(term);
    }, 300);
    return () => clearTimeout(timer);
  }, [active, openId, pages, query, search]);

  useEffect(() => {
    if (!active) return;
    const labels = new ClientRead();
    const counts = new ClientRead();
    labels.run(
      (signal) => reads.labels('', signal),
      (result) =>
        setTags(
          Array.isArray(result?.tags)
            ? result.tags.filter(
                (item) =>
                  typeof item?.tag === 'string' &&
                  item.tag.trim() &&
                  Number.isInteger(item.clients) &&
                  item.clients >= 0,
              )
            : [],
        ),
      () => setTags([]),
    );
    counts.run(
      (signal) => api.customerSegments(salon.orgId, signal),
      setSegments,
      () => setSegments(null),
    );
    return () => {
      labels.cancel();
      counts.cancel();
    };
  }, [active, reads, api, salon.orgId]);

  // Android "back" goes to the day, unless a client card is open (it handles "back" itself).
  useEffect(() => {
    if (!active || openId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [active, onBack, openId]);

  // For a shared phone, only accept the intended card, never the known duplicate.
  async function findCreated(body: NewCustomer) {
    for (const term of [body.phone, body.email]) {
      if (!term) continue;
      const rows = checkedPage(await api.customers(salon.orgId, term));
      const match = rows.find(
        (row) =>
          row.id !== exists?.id &&
          !row.anonymizedAt &&
          row.name === body.name &&
          row.phone === body.phone &&
          (row.email?.toLowerCase() ?? '') === (body.email ?? ''),
      );
      if (match) return match;
    }
  }

  async function addClient(allowDuplicatePhone = false) {
    if (!adding || saving.current) return;
    setAddError('');
    const checked = newCustomerBody(adding, dialForTimeZone(props.timeZone));
    if (!checked.ok) return setAddProblem(checked.problem);
    setAddProblem(null);
    saving.current = true;
    setAddBusy(true);
    const body: NewCustomer = {
      ...checked.body,
      ...(allowDuplicatePhone ? { allowDuplicatePhone: true } : {}),
    };
    const payload = JSON.stringify(checked.body);
    if (creation.current?.payload !== payload) {
      creation.current = {
        payload,
        key: `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
        uncertain: new Set(),
      };
    }
    // The duplicate warning offers two different POST bodies for the same form.
    const attempt = creation.current;
    const key = allowDuplicatePhone ? attempt.key + '-shared' : attempt.key;
    try {
      const recovered = attempt.uncertain.has(key) ? await findCreated(body) : undefined;
      const created = recovered ?? (await api.createCustomer(salon.orgId, body, key));
      // A successful POST with an incomplete response may already have saved the client.
      if (!hasClientId(created)) {
        attempt.uncertain.add(key);
        setAddError(t.error.network);
        return;
      }
      creation.current = null;
      setFormOpen(false);
      setAdding(null);
      setExists(null);
      setNotice(t.clientCard.created);
      dirty.current = true;
      setOpenId(created.id);
    } catch (e) {
      if (e instanceof OfflineError) attempt.uncertain.add(key);
      const there = existingClient(e);
      const problem = contactFieldProblem(e);
      if (there) setExists(there);
      else if (problem) setAddProblem(problem);
      else setAddError(errorText(e, t) || t.error.network);
    } finally {
      saving.current = false;
      setAddBusy(false);
    }
  }

  const { locale, timeZone } = props;
  const dates = useMemo(
    () => new Map<string, { version: number; date: Promise<string | null> }>(),
    [reads],
  );
  const loadLastVisit = useCallback(
    (id: string, version: number) => {
      const cached = dates.get(id);
      if (cached && cached.version === version) return cached.date;
      const pending = reads
        .detail(id, undefined, version)
        .then(({ summary }) => summary.lastVisitAt)
        .catch(() => {
          if (dates.get(id)?.date === pending) dates.delete(id);
          return null;
        });
      dates.set(id, { version, date: pending });
      return pending;
    },
    [reads, dates],
  );
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { key: string }[] }) => {
      const next = new Set(viewableItems.map((row) => row.key));
      setVisible((previous) =>
        previous.size === next.size && viewableItems.every((row) => previous.has(row.key))
          ? previous
          : next,
      );
    },
    [],
  );
  // Search field includes 12px padding and a 1px border on both sides.
  const { stacked, measure } = useClientLayout(16, 26);
  // A later row read can dismiss the failed-write banner. Defer those reads while adding.
  const renderClient = useCallback(
    ({ item }: { item: CustomerList[number] }) => (
      <ClientRow
        stacked={stacked}
        client={item}
        c={c}
        locale={locale}
        timeZone={timeZone}
        onOpen={setOpenId}
        visible={!formOpen && visible.has(item.id)}
        loadLastVisit={loadLastVisit}
      />
    ),
    [c, locale, timeZone, visible, loadLastVisit, formOpen, stacked],
  );

  const clearFilters = useCallback(() => {
    setInactiveDays(0);
    setTag('');
    setSort('name');
    setBirthdays(false);
    setConsented(false);
    setNoShows(false);
    setOnce(false);
    setNewcomers(false);
    setOverdue(false);
  }, []);
  const toggleOverdue = useCallback(() => setOverdue((value) => !value), []);
  const toggleNewcomers = useCallback(() => setNewcomers((value) => !value), []);
  const changeAdding = useCallback(
    (next: ContactsForm) => {
      if (!adding) return;
      setAdding(next);
      if (addProblem && next[addProblem] !== adding[addProblem]) setAddProblem(null);
      if (exists && next[exists.field] !== adding[exists.field]) setExists(null);
    },
    [adding, setAdding, addProblem, exists],
  );

  const onErased = useCallback(() => {
    // Drop the previous page and its retry before refreshing with an empty query.
    pages.cancel();
    pendingSearch.current = false;
    setList(null);
    setQuery('');
    setSearched('');
    submitted.current = '';
    dirty.current = false;
    setRevision((value) => value + 1);
  }, [pages]);

  if (openId) {
    return (
      <ClientScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={openId}
        reads={reads}
        initialClient={list?.find((row) => row.id === openId)}
        onWrite={markDirty}
        onErased={onErased}
        onBookAgain={props.onBookAgain}
        timeZone={props.timeZone}
        notice={notice}
        onBack={() => {
          if (dirty.current) {
            dirty.current = false;
            setRevision((value) => value + 1);
          }
          setOpenId(null);
          setNotice('');
        }}
      />
    );
  }

  const pageHint = clientPageHint(c.first, list?.length ?? 0, hasMore, searched);
  const sortNames = {
    name: c.sortName,
    recent: c.sortRecent,
    visits: c.sortVisits,
    next: c.sortNext,
    paid: c.sortPaid,
  };
  const segmentOptions = [
    {
      label: c.birthdays,
      active: birthdays,
      toggle: () => setBirthdays(!birthdays),
      count: segments?.birthdays,
    },
    {
      label: c.consented,
      active: consented,
      toggle: () => setConsented(!consented),
      count: segments?.consented,
      hint: c.consentedHint,
    },
    {
      label: c.missed,
      active: noShows,
      toggle: () => setNoShows(!noShows),
      count: segments?.noShows,
      hint: c.missedHint,
    },
    {
      label: c.once,
      active: once,
      toggle: () => setOnce(!once),
      count: segments?.once,
      hint: c.onceHint,
    },
  ];
  const activeFilters = [
    ...segmentOptions
      .filter((option) => option.active)
      .map((option) => ({ label: option.label, remove: option.toggle })),
    ...(inactiveDays
      ? [
          {
            label: fill(c.inactiveDays, { days: String(inactiveDays) }),
            remove: () => setInactiveDays(0),
          },
        ]
      : []),
    ...(tag ? [{ label: tag, remove: () => setTag('') }] : []),
    ...(order !== 'name' ? [{ label: sortNames[order], remove: () => setSort('name') }] : []),
  ];
  const count = activeFilters.length + Number(newcomers) + Number(overdue);
  const header = (
    <View style={styles.header}>
      {(props.newcomers || props.overdue || props.once || props.noShows) && (
        <View style={styles.row}>
          <Button kind="link" label={c.back} onPress={onBack} />
        </View>
      )}
      <View style={styles.titleRow}>
        <Heading>{c.title}</Heading>
        {!formOpen && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.clientCard.add}
            onPress={() => {
              if (!adding) setAdding(emptyContacts(props.locale));
              setFormOpen(true);
            }}
            style={styles.primary}
          >
            <Text style={styles.primaryText}>{c.addShort}</Text>
          </Pressable>
        )}
      </View>
      {formOpen && adding ? (
        <Card>
          <Text role="heading" aria-level={2} style={styles.addTitle}>
            {t.clientCard.addTitle}
          </Text>
          <ClientContactsFields
            t={t}
            form={adding}
            onChange={changeAdding}
            disabled={addBusy}
            problem={addProblem}
            duplicate={exists ?? undefined}
            timeZone={props.timeZone}
          />
          {addError || (addBusy && retryRead) ? (
            <ErrorText>{addError || t.error.network}</ErrorText>
          ) : null}
          {exists ? (
            <View style={{ gap: 8 }}>
              <View style={styles.row}>
                {exists.id ? (
                  <Button
                    kind="secondary"
                    disabled={addBusy}
                    label={t.clientCard.openExisting}
                    onPress={() => {
                      setExists(null);
                      setOpenId(exists.id);
                    }}
                  />
                ) : null}
                {exists.field === 'phone' ? (
                  <Button
                    kind="secondary"
                    label={t.clientCard.addAnyway}
                    busy={addBusy}
                    onPress={() => void addClient(true)}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
          <View style={styles.row}>
            <Button label={t.clientCard.create} busy={addBusy} onPress={() => void addClient()} />
            <Button
              kind="link"
              disabled={addBusy}
              label={t.clientCard.cancel}
              onPress={() => {
                creation.current = null;
                setFormOpen(false);
                setAdding(null);
                setExists(null);
                setAddProblem(null);
                setAddError('');
              }}
            />
          </View>
        </Card>
      ) : null}
      <Text style={styles.searchLabel}>{c.search}</Text>
      <View style={styles.searchRow}>
        <TextInput
          onLayout={measure}
          accessibilityLabel={c.search}
          placeholderTextColor={colors.placeholder}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => {
            // Enter on an empty field explicitly refreshes the whole list.
            const term = clientSearchText(query);
            if (!term || submitted.current !== term || Date.now() >= freshUntil.current)
              search(query);
          }}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={c.filters + ' (' + count + ')'}
          onPress={() => setSheetOpen(true)}
          style={styles.filterButton}
        >
          <View style={{ alignItems: 'center', gap: 3 }}>
            {[16, 11, 6].map((width) => (
              <View key={width} style={{ width, height: 2, backgroundColor: colors.ink }} />
            ))}
          </View>
          {count > 0 && <Text style={styles.badge}>{count}</Text>}
        </Pressable>
      </View>
      <View style={styles.row}>
        <FilterChip label={c.inactiveAll} checked={!count} onPress={clearFilters} />
        <FilterChip
          label={c.overdue + segmentCount(segments?.overdue) + (overdue ? ' ×' : '')}
          checked={overdue}
          hint={c.overdueHint}
          onPress={toggleOverdue}
        />
        <FilterChip
          label={c.newShort + segmentCount(segments?.newcomers) + (newcomers ? ' ×' : '')}
          accessibilityLabel={c.newcomers + segmentCount(segments?.newcomers)}
          checked={newcomers}
          hint={c.newcomersHint}
          onPress={toggleNewcomers}
        />
      </View>
      {activeFilters.length > 0 && (
        <View style={styles.row}>
          {activeFilters.map((filter, i) => (
            <FilterChip
              key={i}
              label={filter.label + ' ×'}
              role="button"
              checked
              onPress={filter.remove}
            />
          ))}
        </View>
      )}
      {error && !(retryRead && error === t.error.network) ? <ErrorText>{error}</ErrorText> : null}
      {list === null ? (
        !error ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {t.loading}
          </Text>
        ) : null
      ) : list.length === 0 ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
          <Text style={styles.muted}>{message}</Text>
          <Text style={styles.muted}>{hint}</Text>
        </View>
      ) : pageHint ? (
        <Text style={styles.muted}>{pageHint}</Text>
      ) : null}
    </View>
  );

  return (
    <>
      <FlatList
        renderScrollComponent={(props) => <FormScrollView {...props} />}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        data={list ?? undefined}
        maxToRenderPerBatch={Platform.OS === 'web' ? undefined : 6}
        keyExtractor={clientKey}
        renderItem={renderClient}
        ListHeaderComponent={header}
        ListHeaderComponentStyle={list?.length ? gaps.header : undefined}
        ItemSeparatorComponent={gaps.row}
        ListFooterComponentStyle={gaps.footer}
        ListFooterComponent={
          list?.length && hasMore && clientSearchText(query) === searched ? (
            <View style={styles.row}>
              <Button
                kind="secondary"
                label={c.more}
                busy={moreBusy}
                onPress={() => search(searched, list)}
              />
            </View>
          ) : undefined
        }
      />
      {sheetOpen && (
        <ClientFiltersSheet
          title={c.filters}
          onClose={() => setSheetOpen(false)}
          closeLabel={t.clientCard.cancel}
        >
          <Text style={styles.addTitle}>{c.inactive}</Text>
          <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={c.inactive}>
            {INACTIVE.map((days) => (
              <FilterChip
                key={days}
                role="radio"
                label={days ? fill(c.inactiveDays, { days: String(days) }) : c.inactiveAll}
                checked={inactiveDays === days}
                onPress={() => setInactiveDays(days)}
              />
            ))}
          </View>
          {inactiveDays > 0 && <Text style={styles.muted}>{c.inactiveHint}</Text>}
          {!ownOrder && (
            <>
              <Text style={styles.addTitle}>{c.sort}</Text>
              <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={c.sort}>
                {SORTS.filter((value) => value !== 'paid' || salon.role !== 'staff').map(
                  (value) => (
                    <FilterChip
                      key={value}
                      role="radio"
                      label={sortNames[value]}
                      checked={sort === value}
                      onPress={() => setSort(value)}
                    />
                  ),
                )}
              </View>
            </>
          )}
          <View style={styles.row}>
            {segmentOptions.map((option) => (
              <FilterChip
                key={option.label}
                label={option.label + segmentCount(option.count)}
                checked={option.active}
                onPress={option.toggle}
                hint={option.hint}
              />
            ))}
          </View>
          {tags.length > 0 && (
            <>
              <Text style={styles.addTitle}>{c.tagFilter}</Text>
              <View
                style={styles.row}
                accessibilityRole="radiogroup"
                accessibilityLabel={c.tagFilter}
              >
                <FilterChip
                  role="radio"
                  label={c.allTags}
                  checked={!tag}
                  onPress={() => setTag('')}
                />
                {tags.map((item) => (
                  <FilterChip
                    role="radio"
                    key={item.tag}
                    label={item.tag + ' · ' + item.clients}
                    checked={tag === item.tag}
                    onPress={() => setTag(tag === item.tag ? '' : item.tag)}
                  />
                ))}
              </View>
            </>
          )}
          <Button
            label={c.showResults + (list ? ' (' + list.length + (hasMore ? '+' : '') + ')' : '')}
            onPress={() => setSheetOpen(false)}
          />
          <Button kind="link" label={c.clearFilters} onPress={clearFilters} />
          {salon.role === 'owner' ? (
            <View style={styles.csv}>
              <View style={styles.row}>
                <Button
                  kind="secondary"
                  label={filtered ? c.csvList : c.csv}
                  busy={csvBusy}
                  onPress={() => void downloadCsv()}
                />
              </View>
              <Text style={styles.small}>
                {filtered ? c.csvListHint : Platform.OS === 'web' ? c.csvHint : c.csvHintPhone}
              </Text>
              {csvBusy && retryRead ? (
                <>
                  <ErrorText>{t.error.network}</ErrorText>
                  <Button label={t.offline.retry} onPress={retryRead} kind="secondary" />
                </>
              ) : null}
              {csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
            </View>
          ) : null}
        </ClientFiltersSheet>
      )}
    </>
  );
}

const gaps = listGap(8);
const viewabilityConfig = { itemVisiblePercentThreshold: 1, minimumViewTime: 250 };
const clientKey = (client: CustomerList[number]) => client.id;

const ClientRow = memo(function ClientRow({
  stacked,
  client,
  c,
  locale,
  timeZone,
  onOpen,
  visible,
  loadLastVisit,
}: {
  stacked: boolean;
  visible: boolean;
  loadLastVisit: (id: string, version: number) => Promise<string | null>;
  client: CustomerList[number];
  c: Dictionary['clients'];
  locale: Locale;
  timeZone: string;
  onOpen: (id: string) => void;
}) {
  const contactsId = useId();
  const contacts = [client.phone && usPhone(client.phone), client.email]
    .filter(Boolean)
    .join(' · ');
  const [lastVisit, setLastVisit] = useState<string | null>(null);
  useEffect(() => {
    if (!visible || client.anonymizedAt) return;
    let active = true;
    void loadLastVisit(client.id, client.version).then((date) => {
      if (active) setLastVisit(date);
    });
    return () => {
      active = false;
    };
  }, [visible, client.id, client.version, client.anonymizedAt, loadLastVisit]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${c.card}: ${client.name}`}
      accessibilityValue={contacts ? { text: contacts } : undefined}
      aria-describedby={contacts ? contactsId : undefined}
      onPress={() => onOpen(client.id)}
      style={({ pressed }) => [
        styles.clientRow,
        stacked && styles.stacked,
        pressed && { opacity: 0.7 },
      ]}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{clientInitials(client.name)}</Text>
      </View>
      <View style={[styles.rowDetails, stacked && styles.fullDetails]}>
        <Text style={styles.name}>{client.name}</Text>
        {contacts ? (
          <Text nativeID={contactsId} style={styles.muted}>
            {contacts}
          </Text>
        ) : null}
        {client.birthday ? (
          <Text style={styles.muted}>
            🎂 {birthdayText(client.birthday, locale, c.birthdayToday, timeZone)}
          </Text>
        ) : null}
        {client.tags && client.tags.length > 0 ? (
          <Text style={styles.tags}>{client.tags.join(' · ')}</Text>
        ) : null}
        {lastVisit && !client.anonymizedAt ? (
          <Text style={styles.small}>
            {c.sortRecent}: {dateIn(lastVisit, timeZone, locale)}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = themedStyles(() => ({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16 },
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  primary: {
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    justifyContent: 'center',
    borderRadius: 999,
    maxWidth: '100%',
  },
  primaryText: { color: colors.onAccent, fontWeight: '700', fontSize: 16 },
  clientRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 16,
    backgroundColor: colors.card,
    padding: 14,
  },
  stacked: { flexDirection: 'column' },
  fullDetails: { flex: 0, alignSelf: 'stretch' },
  rowDetails: { flex: 1, minWidth: 0, gap: 3 },
  avatar: {
    minWidth: 42,
    minHeight: 42,
    borderRadius: 21,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '700', color: colors.ink },
  header: { gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  searchLabel: { fontSize: 16, color: colors.ink },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  addTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 10 },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  name: { fontSize: 17, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { color: colors.muted, fontSize: 13 },
  csv: { gap: 6 },
  tags: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  filterButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderWidth: 1,
  },
  badge: {
    position: 'absolute',
    right: -2,
    top: -3,
    backgroundColor: colors.accent,
    color: colors.onAccent,
    borderRadius: 10,
    minWidth: 18,
    textAlign: 'center',
    fontSize: 12,
  },
}));
