import { useFormDraft } from '../formDrafts';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import type {
  BusinessApi,
  ClientFilters,
  ClientSort,
  CustomerList,
  CustomerSegments,
  CustomerTags,
  Locale,
} from '../api';
import { appendClients, birthdayText, clientInitials, clientSearchText, dateIn } from '../clients';
import {
  contactFieldProblem,
  emptyContacts,
  existingClient,
  newCustomerBody,
  type ContactsForm,
} from '../clientContacts';
import type { ClientProblem } from '../newVisit';
import { dialForTimeZone } from '../phone';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { shareCsv } from '../share';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { ClientContactsFields } from './ClientContactsFields';
import { ClientScreen } from './ClientScreen';
import { csvTools } from './csvTools';
import type { SalonChoice } from './SalonsScreen';

const PAGE = 50;
/** Task 140: "who hasn't been for a while" — 0 = everyone. */
const INACTIVE = [0, 30, 60, 90, 180] as const;
/** Task 280: the orders of the list (283: `paid` — who paid the most; owner and managers only). */
const SORTS = ['name', 'recent', 'visits', 'next', 'paid'] as const satisfies readonly ClientSort[];

/** Task 273: " · 3" after a quick filter's name — how many clients it would show. */
function segmentCount(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : ` · ${value}`;
}

export function clientPageHint(template: string, count: number, hasMore: boolean, search: string) {
  return hasMore && !search ? fill(template, { count: String(count) }) : '';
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
}) {
  const { api, t, salon, onBack } = props;
  const c = t.clients;
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [list, setList] = useState<CustomerList | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const offset = useRef(0);
  const submitted = useRef('');
  const pendingSearch = useRef<number | null>(null);
  const saving = useRef(false);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Task 332: the new client being written, what to fix, and a client already there. */
  const [adding, setAdding] = useFormDraft<ContactsForm | null>('clients.adding', null);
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
  const filtered = Boolean(
    searched ||
    inactiveDays ||
    tag ||
    birthdays ||
    consented ||
    newcomers ||
    overdue ||
    noShows ||
    once,
  );

  // Task 280: these filters keep their own order (the newest, the most recently due…).
  const ownOrder = birthdays || newcomers || overdue || noShows || once;
  const order: ClientSort = ownOrder ? 'name' : sort;

  // Task 277: a full page came back — there may be more clients ("Pokaż więcej klientów").
  const [hasMore, setHasMore] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);

  const loadMore = async () => {
    if (!list || moreBusy) return;
    const request = generation.current;
    setMoreBusy(true);
    try {
      const page = await api.customers(
        salon.orgId,
        searched,
        PAGE,
        inactiveDays,
        tag,
        birthdays ? 7 : 0,
        consented,
        newcomers ? 30 : 0,
        overdue,
        noShows,
        once,
        offset.current,
        order,
      );
      if (request !== generation.current) return;
      offset.current += page.length;
      setList(appendClients(list, page));
      setHasMore(page.length === PAGE);
      setError('');
    } catch (e) {
      if (request === generation.current) setError(errorText(e, t));
    } finally {
      if (request === generation.current) setMoreBusy(false);
    }
  };

  const downloadCsv = async () => {
    if (csvBusy) return;
    setCsvBusy(true);
    setCsvInfo('');
    try {
      const file = await api.clientsCsv(salon.orgId, props.locale, filters);
      const result = await shareCsv(file, csvTools());
      setCsvInfo(result === 'failed' ? c.csvFailed : '');
    } catch (e) {
      setCsvInfo(errorText(e, t));
    } finally {
      setCsvBusy(false);
    }
  };

  const search = useCallback(
    async (text: string) => {
      const term = clientSearchText(text);
      if (pendingSearch.current === generation.current && submitted.current === term) return;
      const request = ++generation.current;
      pendingSearch.current = request;
      submitted.current = term;
      setSearched(submitted.current);
      setList(null);
      setError('');
      setMoreBusy(false);
      setHasMore(false);
      try {
        const page = await api.customers(
          salon.orgId,
          submitted.current,
          PAGE,
          inactiveDays,
          tag,
          birthdays ? 7 : 0,
          consented,
          newcomers ? 30 : 0,
          overdue,
          noShows,
          once,
          0,
          order,
        );
        if (request !== generation.current) return;
        offset.current = page.length;
        setList(appendClients([], page));
        setHasMore(page.length === PAGE);
      } catch (e) {
        if (request === generation.current) setError(errorText(e, t));
      } finally {
        if (pendingSearch.current === request) pendingSearch.current = null;
      }
    },
    [
      api,
      salon,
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

  const loadTags = useCallback(async () => {
    try {
      setTags((await api.customerTags(salon.orgId)).tags);
    } catch {
      setTags([]);
    }
  }, [api, salon]);

  useEffect(() => {
    void search(submitted.current);
    return () => {
      generation.current++;
    };
  }, [search]);

  const loadSegments = useCallback(async () => {
    try {
      setSegments(await api.customerSegments(salon.orgId));
    } catch {
      setSegments(null);
    }
  }, [api, salon]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  useEffect(() => {
    void loadSegments();
  }, [loadSegments]);

  // Android "back" goes to the day, unless a client card is open (it handles "back" itself).
  useEffect(() => {
    if (openId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, openId]);

  async function addClient(allowDuplicatePhone = false) {
    if (!adding || saving.current) return;
    const checked = newCustomerBody(adding, dialForTimeZone(props.timeZone));
    if (!checked.ok) return setAddProblem(checked.problem);
    setAddProblem(null);
    setAddError('');
    saving.current = true;
    setAddBusy(true);
    try {
      const created = await api.createCustomer(salon.orgId, {
        ...checked.body,
        ...(allowDuplicatePhone ? { allowDuplicatePhone: true } : {}),
      });
      setAdding(null);
      setExists(null);
      setNotice(t.clientCard.created);
      setOpenId(created.id);
    } catch (e) {
      const there = existingClient(e);
      const problem = contactFieldProblem(e);
      if (there) setExists(there);
      else if (problem) setAddProblem(problem);
      else setAddError(errorText(e, t));
    } finally {
      saving.current = false;
      setAddBusy(false);
    }
  }

  const { locale, timeZone } = props;
  const dates = useMemo(() => new Map<string, Promise<string | null>>(), [api, salon]);
  const loadLastVisit = useCallback(
    (id: string) => {
      const cached = dates.get(id);
      if (cached) return cached;
      const pending = api
        .customer(salon.orgId, id)
        .then(({ summary }) => summary.lastVisitAt)
        .catch(() => {
          dates.delete(id);
          return null;
        });
      dates.set(id, pending);
      return pending;
    },
    [api, salon, dates],
  );
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { key: string }[] }) => {
      setVisible(new Set(viewableItems.map((row) => row.key)));
    },
    [],
  );
  const renderClient = useCallback(
    ({ item }: { item: CustomerList[number] }) => (
      <ClientRow
        client={item}
        c={c}
        locale={locale}
        timeZone={timeZone}
        onOpen={setOpenId}
        visible={visible.has(item.id)}
        loadLastVisit={loadLastVisit}
      />
    ),
    [c, locale, timeZone, visible, loadLastVisit],
  );

  if (openId) {
    return (
      <ClientScreen
        api={api}
        t={t}
        locale={props.locale}
        salon={salon}
        id={openId}
        timeZone={props.timeZone}
        notice={notice}
        onBack={() => {
          setOpenId(null);
          setNotice('');
          void search(searched);
          void loadTags();
          void loadSegments();
        }}
      />
    );
  }

  const pageHint = clientPageHint(c.first, list?.length ?? 0, hasMore, searched);
  const header = (
    <View style={styles.header}>
      <View style={styles.row}>
        <Button kind="link" label={c.back} onPress={onBack} />
      </View>
      <View style={styles.titleRow}>
        <Heading>{c.title}</Heading>
        {!adding && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAdding(emptyContacts(props.locale))}
            style={styles.primary}
          >
            <Text style={styles.primaryText}>{t.clientCard.add}</Text>
          </Pressable>
        )}
      </View>
      {adding ? (
        <Card>
          <Text role="heading" aria-level={2} style={styles.addTitle}>
            {t.clientCard.addTitle}
          </Text>
          <ClientContactsFields
            t={t}
            form={adding}
            onChange={(next) => {
              setAdding(next);
              if (addProblem && next[addProblem] !== adding[addProblem]) setAddProblem(null);
              if (exists && next[exists.field] !== adding[exists.field]) setExists(null);
            }}
            disabled={addBusy}
            problem={addProblem}
            duplicate={exists ?? undefined}
            timeZone={props.timeZone}
          />
          {addError ? <ErrorText>{addError}</ErrorText> : null}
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
                setAdding(null);
                setExists(null);
                setAddProblem(null);
                setAddError('');
              }}
            />
          </View>
        </Card>
      ) : null}
      <View style={styles.searchRow}>
        <TextInput
          accessibilityLabel={c.search}
          placeholder={c.search}
          placeholderTextColor={colors.placeholder}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => void search(query)}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <Button label={c.find} onPress={() => void search(query)} />
      </View>
      <Text style={styles.muted}>{c.inactive}</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={c.inactive}>
        {INACTIVE.map((days) => (
          <Pressable
            accessibilityLabel={
              days === 0 ? c.inactiveAll : fill(c.inactiveDays, { days: String(days) })
            }
            key={days}
            accessibilityRole="radio"
            accessibilityState={{ checked: days === inactiveDays }}
            onPress={() => {
              if (days === inactiveDays) return;
              submitted.current = '';
              setQuery('');
              setInactiveDays(days);
            }}
            style={[styles.chip, days === inactiveDays && styles.chipOn]}
          >
            <Text style={[styles.chipText, days === inactiveDays && styles.chipTextOn]}>
              {days === 0 ? c.inactiveAll : fill(c.inactiveDays, { days: String(days) })}
            </Text>
          </Pressable>
        ))}
      </View>
      {inactiveDays ? <Text style={styles.muted}>{c.inactiveHint}</Text> : null}
      {ownOrder ? null : (
        <>
          <Text style={styles.muted}>{c.sort}</Text>
          <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={c.sort}>
            {SORTS.filter((value) => value !== 'paid' || salon.role !== 'staff').map((value) => (
              <Pressable
                accessibilityLabel={
                  {
                    name: c.sortName,
                    recent: c.sortRecent,
                    visits: c.sortVisits,
                    next: c.sortNext,
                    paid: c.sortPaid,
                  }[value]
                }
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked: value === sort }}
                onPress={() => {
                  if (value === sort) return;
                  submitted.current = '';
                  setQuery('');
                  setSort(value);
                }}
                style={[styles.chip, value === sort && styles.chipOn]}
              >
                <Text style={[styles.chipText, value === sort && styles.chipTextOn]}>
                  {
                    {
                      name: c.sortName,
                      recent: c.sortRecent,
                      visits: c.sortVisits,
                      next: c.sortNext,
                      paid: c.sortPaid,
                    }[value]
                  }
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      <View style={styles.row}>
        <Pressable
          accessibilityLabel={`${c.birthdays} ${segmentCount(segments?.birthdays)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: birthdays }}
          onPress={() => setBirthdays(!birthdays)}
          style={[styles.chip, birthdays && styles.chipOn]}
        >
          <Text style={[styles.chipText, birthdays && styles.chipTextOn]}>
            🎂 {c.birthdays}
            {segmentCount(segments?.birthdays)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`${c.consented} ${segmentCount(segments?.consented)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: consented }}
          accessibilityHint={c.consentedHint}
          onPress={() => setConsented(!consented)}
          style={[styles.chip, consented && styles.chipOn]}
        >
          <Text style={[styles.chipText, consented && styles.chipTextOn]}>
            ✉️ {c.consented}
            {segmentCount(segments?.consented)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`${c.newcomers} ${segmentCount(segments?.newcomers)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: newcomers }}
          accessibilityHint={c.newcomersHint}
          onPress={() => setNewcomers(!newcomers)}
          style={[styles.chip, newcomers && styles.chipOn]}
        >
          <Text style={[styles.chipText, newcomers && styles.chipTextOn]}>
            🌱 {c.newcomers}
            {segmentCount(segments?.newcomers)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`${c.overdue} ${segmentCount(segments?.overdue)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: overdue }}
          accessibilityHint={c.overdueHint}
          onPress={() => setOverdue(!overdue)}
          style={[styles.chip, overdue && styles.chipOn]}
        >
          <Text style={[styles.chipText, overdue && styles.chipTextOn]}>
            ⏰ {c.overdue}
            {segmentCount(segments?.overdue)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`${c.missed} ${segmentCount(segments?.noShows)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: noShows }}
          accessibilityHint={c.missedHint}
          onPress={() => setNoShows(!noShows)}
          style={[styles.chip, noShows && styles.chipOn]}
        >
          <Text style={[styles.chipText, noShows && styles.chipTextOn]}>
            🚫 {c.missed}
            {segmentCount(segments?.noShows)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`${c.once} ${segmentCount(segments?.once)}`}
          accessibilityRole="switch"
          accessibilityState={{ checked: once }}
          accessibilityHint={c.onceHint}
          onPress={() => setOnce(!once)}
          style={[styles.chip, once && styles.chipOn]}
        >
          <Text style={[styles.chipText, once && styles.chipTextOn]}>
            👋 {c.once}
            {segmentCount(segments?.once)}
          </Text>
        </Pressable>
      </View>
      {newcomers ? <Text style={styles.muted}>{c.newcomersHint}</Text> : null}
      {overdue ? <Text style={styles.muted}>{c.overdueHint}</Text> : null}
      {noShows ? <Text style={styles.muted}>{c.missedHint}</Text> : null}
      {once ? <Text style={styles.muted}>{c.onceHint}</Text> : null}
      {tags.length > 0 ? (
        <>
          <Text style={styles.muted}>{c.tagFilter}</Text>
          <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={c.tagFilter}>
            {[{ tag: '', clients: 0 }, ...tags].map((item) => (
              <Pressable
                accessibilityLabel={item.tag ? `${item.tag} · ${item.clients}` : c.allTags}
                key={item.tag || '*'}
                accessibilityRole="radio"
                accessibilityState={{ checked: item.tag === tag }}
                onPress={() => {
                  if (!item.tag && !tag) return;
                  submitted.current = '';
                  setQuery('');
                  setTag(item.tag === tag ? '' : item.tag);
                }}
                style={[styles.chip, item.tag === tag && styles.chipOn]}
              >
                <Text style={[styles.chipText, item.tag === tag && styles.chipTextOn]}>
                  {item.tag ? `${item.tag} · ${item.clients}` : c.allTags}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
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
          {csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
        </View>
      ) : null}

      {list === null ? (
        !error ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {t.loading}
          </Text>
        ) : null
      ) : list.length === 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {birthdays
            ? c.birthdaysNone
            : newcomers
              ? c.newcomersNone
              : overdue
                ? c.overdueNone
                : noShows
                  ? c.missedNone
                  : once
                    ? c.onceNone
                    : consented
                      ? c.consentedNone
                      : inactiveDays
                        ? c.inactiveNone
                        : c.none}
        </Text>
      ) : pageHint ? (
        <Text style={styles.muted}>{pageHint}</Text>
      ) : null}
    </View>
  );

  return (
    <FlatList
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={viewabilityConfig}
      data={list ?? undefined}
      keyExtractor={clientKey}
      renderItem={renderClient}
      ListHeaderComponent={header}
      ListFooterComponent={
        list?.length && hasMore ? (
          <View style={styles.row}>
            <Button kind="secondary" label={c.more} busy={moreBusy} onPress={loadMore} />
          </View>
        ) : undefined
      }
    />
  );
}

const viewabilityConfig = { itemVisiblePercentThreshold: 1, minimumViewTime: 250 };
const clientKey = (client: CustomerList[number]) => client.id;

const ClientRow = memo(function ClientRow({
  client,
  c,
  locale,
  timeZone,
  onOpen,
  visible,
  loadLastVisit,
}: {
  visible: boolean;
  loadLastVisit: (id: string) => Promise<string | null>;
  client: CustomerList[number];
  c: Dictionary['clients'];
  locale: Locale;
  timeZone: string;
  onOpen: (id: string) => void;
}) {
  const [lastVisit, setLastVisit] = useState<string | null>(null);
  useEffect(() => {
    if (!visible || client.anonymizedAt) return;
    let active = true;
    void loadLastVisit(client.id).then((date) => {
      if (active) setLastVisit(date);
    });
    return () => {
      active = false;
    };
  }, [visible, client.id, client.anonymizedAt, loadLastVisit]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${c.card}: ${client.name}`}
      onPress={() => onOpen(client.id)}
      style={({ pressed }) => [styles.clientRow, pressed && { opacity: 0.7 }]}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{clientInitials(client.name)}</Text>
      </View>
      <View style={styles.rowDetails}>
        <Text style={styles.name}>{client.name}</Text>
        {client.phone || client.email ? (
          <Text style={styles.muted}>
            {[client.phone, client.email].filter(Boolean).join(' · ')}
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

const styles = StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 16, gap: 8 },
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  primary: {
    backgroundColor: colors.ink,
    paddingHorizontal: 16,
    paddingVertical: 10,
    justifyContent: 'center',
    borderRadius: 999,
    maxWidth: '100%',
  },
  primaryText: { color: colors.card, fontWeight: '700', fontSize: 16 },
  clientRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 16,
    backgroundColor: colors.card,
    padding: 14,
  },
  rowDetails: { flex: 1, minWidth: 0, gap: 3 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '700', color: colors.ink },
  header: { gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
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
  tags: { color: colors.accent, fontSize: 14, fontWeight: '600' },
  chip: {
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { color: colors.ink, fontSize: 14 },
  chipTextOn: { color: '#fff', fontWeight: '600' },
});
