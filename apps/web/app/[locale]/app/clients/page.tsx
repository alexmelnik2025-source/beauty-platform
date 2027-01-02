'use client';

import { MergeCards } from '@/components/MergeCards';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ClientGuard } from '@/components/guard/ClientGuard';
import { ClientLoyalty } from '@/components/loyalty/ClientLoyalty';
import { can } from '@/lib/access';
import { useSession, useSalonTag } from '@/components/Session';
import { PhoneField } from '@/components/PhoneField';
import { dialForTimeZone, normalizePhone, formatPhone } from '@/lib/phone';
import { ErrorBox, FieldError, Sheet, Spinner } from '@/components/ui';
import { api, ApiError, apiResponse, newIdempotencyKey } from '@/lib/api';
import { EMAIL_SHAPE, PHONE_SHAPE } from '@/lib/contact-check';
import { errorText, fill, LOCALES, localeCode, useI18n } from '@/lib/i18n';
import { formatPrice, todayIn } from '@/lib/time';
import type { Customer, CustomerDetail, CustomerSegments, CustomerTags } from '@/lib/types';
import { salonTag } from '@/lib/us';

/** Task 659: the client card's fields that can show an error under them. */
type ClientField = 'name' | 'phone' | 'email';
const CLIENT_FIELDS: ClientField[] = ['name', 'phone', 'email'];
/** Task 689: where the cursor goes for each field with an error (the first on screen). */
const CLIENT_INPUT: Record<ClientField, string> = {
  name: 'input[name="name"]',
  phone: 'input[type="tel"]',
  email: 'input[type="email"]',
};

/** The fields the server's validation answer is about; empty when it is about something else. */
function clientFieldsOf(err: unknown): ClientField[] {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_ERROR') return [];
  if (!Array.isArray(err.details)) return [];
  const paths = (err.details as { path?: string }[]).map((d) => d.path);
  return CLIENT_FIELDS.filter((f) => paths.includes(f));
}

type ClientRow = Customer;

/** Task 140: the choices of "haven't been for a while", in days. */
const INACTIVE_DAYS = [30, 60, 90, 180];
/** Task 277: clients per page of the list (the most the API gives at once). */
const PAGE = 100;
/**
 * Task 279: the orders of the list; task 281: the nearest booked visit first; task 283: who paid
 * the most first (owners and managers only — specialists do not see the money).
 */
const SORTS = ['name', 'recent', 'visits', 'next', 'paid'] as const;
type Sort = (typeof SORTS)[number];

type ClientDetail = CustomerDetail;

export default function ClientsPage() {
  const { t, locale } = useI18n();
  const salonTagNow = useSalonTag();
  const { orgId, role, permissions, locations, location } = useSession();
  // The birthday filter uses the first accessible salon's day.
  const today = todayIn(locations[0]?.timezone ?? location.timezone).slice(5);
  // Task 240: a birthday is a contact detail.
  const contacts = permissions.viewClientContacts !== false;
  const [search, setSearch] = useState('');
  // Task 140: "haven't been for a while" — 0 = everyone.
  const [inactiveDays, setInactiveDays] = useState(0);
  // Task 224: only clients with this label; '' = everyone.
  const [tag, setTag] = useState('');
  const [tags, setTags] = useState<CustomerTags['tags']>([]);
  // Task 273: how many clients each quick filter would show (null until loaded or on an error).
  const [segments, setSegments] = useState<CustomerSegments | null>(null);
  // Task 240: only clients with a birthday in the next 7 days.
  const [birthdays, setBirthdays] = useState(false);
  // Task 245: only clients who agreed to the salon messages.
  const [consented, setConsented] = useState(false);
  // Task 248: only clients whose first visit was in the last 30 days, newest first.
  const [newcomers, setNewcomers] = useState(false);
  // Task 262: only regular clients past their usual break with nothing booked.
  const [overdue, setOverdue] = useState(false);
  // Task 264: only clients who did not come at least once in the last year.
  const [noShows, setNoShows] = useState(false);
  // Task 270: only clients who came once (30–365 days ago) and have nothing booked.
  const [once, setOnce] = useState(false);
  // Task 279: A–Z, the latest visit first or the most visits first.
  const [sort, setSort] = useState<Sort>('name');
  const [exporting, setExporting] = useState(false);
  const [rows, setRows] = useState<ClientRow[] | null>(null);
  // Task 277: a full page came back — there may be more clients ("Pokaż więcej").
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /**
   * Task 781 (owner's rule: errors where the action is): a refused "Pokaż więcej klientów" is
   * said under that button at the bottom of the list, not at the top where nobody looking at the
   * button sees it.
   */
  const [moreError, setMoreError] = useState('');
  /**
   * Task 827 (owner's rule: errors where the action is): a refused CSV is said right under the
   * export button in the page head, not in the box above the list.
   */
  const [csvError, setCsvError] = useState('');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [error, setError] = useState('');
  // Task 272: the filters were read from the address; from now on they are written back to it.
  const [fromAddress, setFromAddress] = useState(false);

  // Task 217: "/app/clients?open=<id>" (from "Najlepsi klienci" in the report) opens that card.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('open');
    if (id) setOpen(id);
    // Task 249: "/app/clients?new=1" (from "Nowi klienci" in the report) shows the new clients.
    if (params.get('new') === '1') setNewcomers(true);
    // Task 263: "/app/clients?overdue=1" (from "Pora wrócić" in the report).
    if (params.get('overdue') === '1') setOverdue(true);
    // Task 265: "/app/clients?noShows=1" (from "Nie przyszli" in the report).
    if (params.get('noShows') === '1') setNoShows(true);
    // Task 271: "/app/clients?once=1" (from "Byli tylko raz" in the report).
    if (params.get('once') === '1') setOnce(true);
    // Task 272: the other filters come back from the address too (a reload, a saved link).
    if (params.get('birthdays') === '1') setBirthdays(true);
    if (params.get('consented') === '1') setConsented(true);
    const inactive = Number(params.get('inactive'));
    if (INACTIVE_DAYS.includes(inactive)) setInactiveDays(inactive);
    const label = params.get('tag')?.trim();
    if (label) setTag(label.slice(0, 30));
    const order = SORTS.find((s) => s === params.get('sort'));
    if (order) setSort(order);
    setFromAddress(true);
  }, []);

  // Task 272: the switched-on filters stay in the address, so a reload or a saved link keeps them.
  useEffect(() => {
    if (!fromAddress) return;
    const params = new URLSearchParams(window.location.search);
    const flag = (key: string, on: boolean) => (on ? params.set(key, '1') : params.delete(key));
    flag('new', newcomers);
    flag('overdue', overdue);
    flag('noShows', noShows);
    flag('once', once);
    flag('birthdays', birthdays);
    flag('consented', consented);
    if (inactiveDays) params.set('inactive', String(inactiveDays));
    else params.delete('inactive');
    if (tag) params.set('tag', tag);
    else params.delete('tag');
    if (sort !== 'name') params.set('sort', sort);
    else params.delete('sort');
    const query = params.toString();
    const next = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, [
    fromAddress,
    newcomers,
    overdue,
    noShows,
    once,
    birthdays,
    consented,
    inactiveDays,
    tag,
    sort,
  ]);

  /** The list's filters — also what "Export this list" sends (task 275). */
  const filters = useMemo(
    () => ({
      search: search.trim() || undefined,
      inactiveDays: inactiveDays || undefined,
      tag: tag || undefined,
      birthdayDays: birthdays ? 7 : undefined,
      marketing: consented ? ('yes' as const) : undefined,
      newDays: newcomers ? 30 : undefined,
      overdue: overdue ? ('yes' as const) : undefined,
      noShows: noShows ? ('yes' as const) : undefined,
      once: once ? ('yes' as const) : undefined,
    }),
    [search, inactiveDays, tag, birthdays, consented, newcomers, overdue, noShows, once],
  );
  /** Task 275: with any filter on, the CSV holds only the clients of the list. */
  const filtered = Object.values(filters).some((value) => value !== undefined);
  /** Task 279: these filters keep their own order (the newest, the most recently due…). */
  const ownOrder = newcomers || overdue || noShows || once || birthdays;
  /** The list's query: the filters and the order. */
  const listQuery = useMemo(
    () => ({ ...filters, sort: ownOrder || sort === 'name' ? undefined : sort }),
    [filters, ownOrder, sort],
  );

  // Invalidate both pages as soon as the filters change, including the debounce interval.
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoadingMore(false);
    setError('');
    setMoreError('');
    try {
      const page = await api<ClientRow[]>(`/v1/organizations/${orgId}/customers`, {
        query: { ...listQuery, limit: PAGE },
      });
      if (current !== generation.current) return;
      setRows(page);
      setHasMore(page.length === PAGE);
    } catch (err) {
      if (current === generation.current) setError(errorText(t, err));
    }
  }, [orgId, listQuery, t]);

  /** Task 277: the next page of the same list, added below. */
  async function loadMore(): Promise<void> {
    if (!rows || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    setMoreError('');
    try {
      const page = await api<ClientRow[]>(`/v1/organizations/${orgId}/customers`, {
        query: { ...listQuery, limit: PAGE, offset: rows.length },
      });
      if (current !== generation.current) return;
      const seen = new Set(rows.map((c) => c.id));
      setRows([...rows, ...page.filter((c) => !seen.has(c.id))]);
      setHasMore(page.length === PAGE);
    } catch (err) {
      if (current === generation.current) setMoreError(errorText(t, err));
    } finally {
      if (current === generation.current) setLoadingMore(false);
    }
  }

  /** Task 224: the salon's labels for the chips above the list (refreshed after a card is saved). */
  const tagsGeneration = useRef(0);
  const loadTags = useCallback(async () => {
    const current = ++tagsGeneration.current;
    try {
      const res = await api<CustomerTags>(`/v1/organizations/${orgId}/customers/tags`);
      if (current === tagsGeneration.current) setTags(res.tags);
    } catch {
      if (current === tagsGeneration.current) setTags([]);
    }
  }, [orgId]);

  /** Task 273: the numbers next to the quick filters (refreshed after a card is saved). */
  const loadSegments = useCallback(async () => {
    try {
      setSegments(await api<CustomerSegments>(`/v1/organizations/${orgId}/customers/segments`));
    } catch {
      setSegments(null);
    }
  }, [orgId]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  useEffect(() => {
    void loadSegments();
  }, [loadSegments]);

  /**
   * Task 21: the owner downloads all clients as a CSV file (column names in the cabinet language);
   * task 275: with filters on — only the clients of the list.
   */
  async function exportCsv(): Promise<void> {
    if (exporting) return;
    setExporting(true);
    setCsvError('');
    try {
      const lang = (['pl', 'uk', 'ru', 'en'] as const).find((l) => l === locale) ?? 'pl';
      const res = await apiResponse(`/v1/organizations/${orgId}/customers/export.csv`, {
        query: { lang, ...listQuery },
      });
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
        'klienci.csv';
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      setCsvError(errorText(t, err));
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    setRows(null);
    setError('');
    const timer = window.setTimeout(() => void load(), 250);
    return () => {
      generation.current++;
      window.clearTimeout(timer);
    };
  }, [load]);

  return (
    <>
      <div className="page-head">
        <h1>{t.clients.title}</h1>
        <div className="page-head__actions">
          {role === 'owner' && (
            <button
              type="button"
              className="btn btn--quiet btn--small"
              title={filtered ? t.clients.exportListHint : t.clients.exportHint}
              disabled={exporting}
              aria-describedby={csvError ? 'clients-csv-error' : undefined}
              onClick={() => void exportCsv()}
            >
              {filtered ? t.clients.exportList : t.clients.export}
            </button>
          )}
          <button type="button" className="btn btn--small" onClick={() => setOpen('new')}>
            + {t.clients.add}
          </button>
        </div>
      </div>
      <div className="page">
        <FieldError id="clients-csv-error" text={csvError} />
        <input
          className="input"
          type="search"
          placeholder={t.clients.search}
          aria-label={t.actions.search}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="field">
          <span>{t.clients.inactive.label}</span>
          <select
            className="input"
            value={inactiveDays}
            onChange={(e) => setInactiveDays(Number(e.target.value))}
          >
            <option value={0}>{t.clients.inactive.all}</option>
            {INACTIVE_DAYS.map((days) => (
              <option key={days} value={days}>
                {fill(t.clients.inactive.days, { days: String(days) })}
              </option>
            ))}
          </select>
        </label>
        {inactiveDays ? <p className="small muted">{t.clients.inactive.hint}</p> : null}
        {ownOrder ? null : (
          <label className="field">
            <span>{t.clients.sort.label}</span>
            <select
              className="input"
              data-testid="clients-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
            >
              {SORTS.filter((order) => order !== 'paid' || role !== 'staff').map((order) => (
                <option key={order} value={order}>
                  {t.clients.sort[order]}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="chips tag-filter">
          {contacts ? (
            <>
              <button
                type="button"
                aria-pressed={birthdays}
                onClick={() => setBirthdays(!birthdays)}
              >
                🎂 {t.clients.birthdays} <SegmentCount value={segments?.birthdays} />
              </button>
              <button
                type="button"
                aria-pressed={consented}
                title={t.clients.consentedHint}
                onClick={() => setConsented(!consented)}
              >
                ✉️ {t.clients.consented} <SegmentCount value={segments?.consented} />
              </button>
            </>
          ) : null}
          <button
            type="button"
            aria-pressed={newcomers}
            title={t.clients.newcomersHint}
            onClick={() => setNewcomers(!newcomers)}
          >
            🌱 {t.clients.newcomers} <SegmentCount value={segments?.newcomers} />
          </button>
          <button
            type="button"
            aria-pressed={overdue}
            title={t.clients.overdueHint}
            onClick={() => setOverdue(!overdue)}
          >
            ⏰ {t.clients.overdue} <SegmentCount value={segments?.overdue} />
          </button>
          <button
            type="button"
            aria-pressed={noShows}
            title={t.clients.noShowsHint}
            onClick={() => setNoShows(!noShows)}
          >
            🚫 {t.clients.noShows} <SegmentCount value={segments?.noShows} />
          </button>
          <button
            type="button"
            aria-pressed={once}
            title={t.clients.onceHint}
            onClick={() => setOnce(!once)}
          >
            👋 {t.clients.once} <SegmentCount value={segments?.once} />
          </button>
        </div>
        {newcomers ? <p className="small muted">{t.clients.newcomersHint}</p> : null}
        {overdue ? <p className="small muted">{t.clients.overdueHint}</p> : null}
        {noShows ? <p className="small muted">{t.clients.noShowsHint}</p> : null}
        {once ? <p className="small muted">{t.clients.onceHint}</p> : null}
        {tags.length ? (
          <div className="chips tag-filter" role="group" aria-label={t.clients.tagFilter}>
            <button type="button" aria-pressed={tag === ''} onClick={() => setTag('')}>
              {t.clients.allTags}
            </button>
            {tags.map((item) => (
              <button
                key={item.tag}
                type="button"
                aria-pressed={tag === item.tag}
                onClick={() => setTag(tag === item.tag ? '' : item.tag)}
              >
                {item.tag} <span className="muted">{item.clients}</span>
              </button>
            ))}
          </div>
        ) : null}
        <ErrorBox>{error}</ErrorBox>
        {rows === null ? (
          error ? null : (
            <Spinner />
          )
        ) : rows.length === 0 ? (
          <p className="note">
            {birthdays
              ? t.clients.birthdaysNone
              : newcomers
                ? t.clients.newcomersNone
                : overdue
                  ? t.clients.overdueNone
                  : noShows
                    ? t.clients.noShowsNone
                    : once
                      ? t.clients.onceNone
                      : consented
                        ? t.clients.consentedNone
                        : inactiveDays
                          ? t.clients.inactive.none
                          : search || tag
                            ? t.clients.notFound
                            : t.clients.empty}
          </p>
        ) : (
          <ul className="list">
            {rows.map((c) => (
              <li key={c.id}>
                <button type="button" className="list-row" onClick={() => setOpen(c.id)}>
                  <span className="grow">
                    <strong>{c.name}</strong>
                    <span className="small muted">
                      {[c.phone && formatPhone(c.phone), c.email].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {c.birthday && birthdays ? (
                    <span className="chip">
                      🎂 {birthdayText(c.birthday, today, salonTagNow, t)}
                    </span>
                  ) : null}
                  {c.tags?.length ? (
                    <span className="chips">
                      {c.tags.slice(0, 2).map((tag) => (
                        <span key={tag} className="chip">
                          {tag}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
        {rows?.length && hasMore ? (
          <div>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              disabled={loadingMore}
              aria-describedby={moreError ? 'clients-more-error' : undefined}
              onClick={() => void loadMore()}
            >
              {t.clients.more}
            </button>
            <FieldError id="clients-more-error" text={moreError} />
          </div>
        ) : null}
      </div>
      {open ? (
        <ClientSheet
          orgId={orgId}
          id={open === 'new' ? null : open}
          knownTags={tags.map((item) => item.tag)}
          onClose={() => setOpen(null)}
          onSaved={(erased) => {
            setOpen(null);
            setRows(null);
            setTags([]);
            if (erased) {
              const url = new URL(window.location.href);
              url.searchParams.delete('open');
              window.history.replaceState(window.history.state, '', url);
              setSearch('');
              setTag('');
            }
            // Clearing a filter schedules its own request.
            if (!erased || (!search && !tag)) void load();
            void loadTags();
            void loadSegments();
          }}
        />
      ) : null}
    </>
  );
}

/** Task 273: the number of clients a quick filter would show, after its name. */
function SegmentCount({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return null;
  return <span className="muted segment-count">{value}</span>;
}

/** "vip, , broda " → ['vip', 'broda'] (the server keeps at most 10 labels of 30 characters). */
/** Task 240: "MM-DD" → "15 marca", or "dziś" on the day. */
function birthdayText(
  birthday: string,
  today: string,
  tag: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (birthday === today) return t.clients.birthdayToday;
  const [month, day] = birthday.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2000, month - 1, day)));
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Task 240: day and month of the birthday, no year; '' while either is not chosen. */
function BirthdayField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const tag = useSalonTag();
  const [month, setMonth] = useState(value ? Number(value.slice(0, 2)) : 0);
  const [day, setDay] = useState(value ? Number(value.slice(3, 5)) : 0);
  const monthName = new Intl.DateTimeFormat(tag, {
    month: 'long',
    timeZone: 'UTC',
  });
  function change(nextMonth: number, nextDay: number) {
    const last = nextMonth ? DAYS_IN_MONTH[nextMonth - 1]! : 31;
    const fixedDay = Math.min(nextDay, last);
    setMonth(nextMonth);
    setDay(fixedDay);
    onChange(
      nextMonth && fixedDay
        ? `${String(nextMonth).padStart(2, '0')}-${String(fixedDay).padStart(2, '0')}`
        : '',
    );
  }
  const days = month ? DAYS_IN_MONTH[month - 1]! : 31;
  return (
    <fieldset className="field">
      <legend>🎂 {t.clients.birthday}</legend>
      <div className="row">
        <select
          aria-label={t.clients.birthdayDay}
          value={day}
          onChange={(e) => change(month, Number(e.target.value))}
        >
          <option value={0}>—</option>
          {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          aria-label={t.clients.birthdayMonth}
          value={month}
          onChange={(e) => change(Number(e.target.value), day)}
        >
          <option value={0}>—</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>
              {monthName.format(new Date(Date.UTC(2000, m - 1, 1)))}
            </option>
          ))}
        </select>
      </div>
      <span className="small muted">{t.clients.birthdayHint}</span>
    </fieldset>
  );
}

function tagList(input: string): string[] {
  return [
    ...new Set(
      input
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

function ClientSheet({
  orgId,
  id,
  knownTags,
  onClose,
  onSaved,
}: {
  orgId: string;
  id: string | null;
  /** Task 226: the salon's labels, most used first — offered under the label field. */
  knownTags: string[];
  onClose: () => void;
  onSaved: (erased?: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const tag = useSalonTag();
  const session = useSession();
  const dial = dialForTimeZone(session.location.timezone);
  const [client, setClient] = useState<ClientDetail | null>(null);
  const [form, setForm] = useState({
    name: '',
    phone: `+${dial} `,
    email: '',
    locale: locale as string,
    note: '',
    tags: '',
    birthday: '',
  });
  const contacts =
    !client || (session.permissions.viewClientContacts !== false && client.phone !== null);
  const notes = !client || session.permissions.viewClientNotes !== false;
  const creation = useRef<{ payload: string; key: string; confirmed: boolean } | null>(null);
  const [duplicate, setDuplicate] = useState(false);
  const [error, setError] = useState('');
  /**
   * Task 659 (owner's rule: errors at the field): the fields with an error shown under them —
   * a blank name before sending, the server's answer about the name, phone or e-mail, a phone
   * another client already has. Editing a field takes its error away.
   */
  const [problems, setProblems] = useState<ClientField[]>([]);
  /** Task 689: the phone was left empty (only the country code) — "Uzupełnij to pole.". */
  const [phoneEmpty, setPhoneEmpty] = useState(false);
  /**
   * Task 815 (owner's rule: errors where the action is): a refused save that names no field is
   * said under "Zapisz" at the bottom of the card, not at its top; the typed data stays.
   */
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  // Any change to the card takes the refused-save line away.
  useEffect(() => setSaveError(''), [form]);

  useEffect(() => {
    if (!id) return;
    api<ClientDetail>(`/v1/organizations/${orgId}/customers/${id}`)
      .then((c) => {
        setClient(c);
        setForm({
          name: c.name,
          phone: c.phone ?? '',
          email: c.email ?? '',
          locale: c.locale,
          note: c.note ?? '',
          tags: (c.tags ?? []).join(', '),
          birthday: c.birthday ?? '',
        });
      })
      .catch((err) => setError(errorText(t, err)));
  }, [id, orgId, t]);

  async function save(e: FormEvent, allowDuplicatePhone = false) {
    e.preventDefault();
    if (busy) return;
    const formEl = (e.currentTarget as HTMLElement | null)?.closest('form') ?? null;
    setError('');
    setSaveError('');
    // Task 689 (owner's rule: errors at the field): no browser checks (they showed a bubble) — an
    // empty name or phone and a wrong phone or e-mail are said under them; the cursor to the first.
    const phone = normalizePhone(form.phone, dial);
    const noPhone = /^(\+\d{0,4})?$/.test(form.phone.replace(/[\s()-]/g, ''));
    const found: ClientField[] = [];
    if (!form.name.trim()) found.push('name');
    // A walk-in saved without a phone keeps none: its note, tags or e-mail can still be saved.
    const stillNone = client?.phone === '' && noPhone;
    if (contacts && !stillNone && (noPhone || !PHONE_SHAPE.test(phone))) found.push('phone');
    if (contacts && form.email.trim() && !EMAIL_SHAPE.test(form.email.trim())) found.push('email');
    if (found.length > 0) {
      setDuplicate(false);
      setPhoneEmpty(noPhone);
      setProblems(found);
      formEl?.querySelector<HTMLInputElement>(CLIENT_INPUT[found[0]!])?.focus();
      return;
    }
    setPhoneEmpty(false);
    setProblems([]);
    setBusy(true);
    const tags = form.tags
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      if (client) {
        await api(`/v1/organizations/${orgId}/customers/${client.id}`, {
          method: 'PATCH',
          body: {
            version: client.version,
            name: form.name,
            locale: form.locale,
            ...(notes ? { note: form.note || null, tags } : {}),
            ...(contacts
              ? {
                  ...(stillNone ? {} : { phone }),
                  email: form.email || null,
                  ...(form.birthday !== (client.birthday ?? '')
                    ? { birthday: form.birthday || null }
                    : {}),
                }
              : {}),
          },
        });
      } else {
        const body = {
          name: form.name,
          phone,
          ...(form.email ? { email: form.email } : {}),
          locale: form.locale,
          ...(form.note ? { note: form.note } : {}),
          tags,
          ...(form.birthday ? { birthday: form.birthday } : {}),
        };
        // After a lost response, Save must also replay an explicit "Add anyway".
        const payload = JSON.stringify([orgId, body]);
        let attempt = creation.current;
        if (attempt?.payload !== payload || (allowDuplicatePhone && !attempt.confirmed)) {
          attempt = { payload, key: newIdempotencyKey(), confirmed: allowDuplicatePhone };
          creation.current = attempt;
        }
        await api(`/v1/organizations/${orgId}/customers`, {
          method: 'POST',
          idempotencyKey: attempt.key,
          body: { ...body, allowDuplicatePhone: attempt.confirmed },
        });
      }
      onSaved();
    } catch (err) {
      const dup = err instanceof ApiError && err.code === 'CUSTOMER_PHONE_EXISTS';
      const fields = dup ? (['phone'] as ClientField[]) : clientFieldsOf(err);
      setDuplicate(dup);
      setProblems(fields);
      if (fields.length === 0)
        setSaveError(
          err instanceof ApiError && err.code === 'VERSION_CONFLICT'
            ? t.sellerProfile.reload
            : errorText(t, err),
        );
      setBusy(false);
    }
  }

  if (id && !client) {
    return (
      <Sheet title={t.clients.title} onClose={onClose}>
        {error ? <ErrorBox>{error}</ErrorBox> : <Spinner />}
      </Sheet>
    );
  }

  const visitZones = new Map(session.locations.map((l) => [l.id, l.timezone]));
  const visitDate = (iso: string, locationId?: string) => {
    const timeZone = (locationId && visitZones.get(locationId)) || session.location.timezone;
    return new Intl.DateTimeFormat(salonTag(locale, timeZone), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone,
    }).format(new Date(iso));
  };
  const day = (iso: string, appointmentId?: string | null) =>
    visitDate(
      iso,
      client?.visits.find((v) => (appointmentId ? v.id === appointmentId : v.start === iso))
        ?.locationId,
    );
  const erasedOn = client?.anonymizedAt
    ? new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', year: 'numeric' }).format(
        new Date(client.anonymizedAt),
      )
    : null;

  const problemText: Record<ClientField, string> = {
    name: t.booking.nameInvalid,
    phone: duplicate
      ? t.errors.CUSTOMER_PHONE_EXISTS
      : phoneEmpty
        ? t.onboarding.fieldRequired
        : t.booking.phoneInvalid,
    email: t.booking.emailInvalid,
  };
  const problem = (field: ClientField) =>
    problems.includes(field) ? problemText[field] : undefined;
  /** Editing a field takes its error away (and the "add anyway" offer with the phone's). */
  const edit = (field: ClientField, change: Partial<typeof form>) => {
    setForm({ ...form, ...change });
    if (problems.includes(field)) setProblems(problems.filter((f) => f !== field));
    if (field === 'phone') setDuplicate(false);
  };
  const invalid = (field: ClientField) => ({
    'aria-invalid': problems.includes(field) || undefined,
    'aria-describedby': problems.includes(field) ? `client-${field}-error` : undefined,
  });

  return (
    <Sheet
      title={
        client ? (
          <span style={{ display: 'block', maxHeight: '30dvh', overflowY: 'auto' }}>
            {client.name}
          </span>
        ) : (
          t.clients.add
        )
      }
      onClose={onClose}
    >
      {client?.phone && !erasedOn && session.role !== 'staff' && !busy ? (
        <MergeCards key={orgId + client.id} id={client.id} onMerged={() => onSaved(true)} />
      ) : null}
      {erasedOn ? (
        <p className="note" role="status">
          {fill(t.clients.anonymized, { date: erasedOn })}
        </p>
      ) : null}
      <form noValidate className="form" onSubmit={(e) => void save(e)} hidden={Boolean(erasedOn)}>
        <ErrorBox>{error}</ErrorBox>
        <fieldset disabled={busy} style={{ display: 'contents' }}>
          <label className="field">
            <span>{t.clients.name}</span>
            <input
              required
              name="name"
              value={form.name}
              {...invalid('name')}
              onChange={(e) => edit('name', { name: e.target.value })}
            />
            <FieldError id="client-name-error" text={problem('name')} />
          </label>
          {contacts ? (
            <div className="row">
              <PhoneField
                label={t.clients.phone}
                required
                value={form.phone}
                defaultDial={dial}
                error={problem('phone')}
                onChange={(phone) => edit('phone', { phone })}
              />
              <label className="field">
                <span>{t.clients.email}</span>
                <input
                  type="email"
                  value={form.email}
                  {...invalid('email')}
                  onChange={(e) => edit('email', { email: e.target.value })}
                />
                <FieldError id="client-email-error" text={problem('email')} />
              </label>
            </div>
          ) : null}
          {duplicate && !client ? (
            <button
              type="button"
              className="btn btn--quiet"
              disabled={busy}
              onClick={(e) => void save(e as unknown as FormEvent, true)}
            >
              {t.clients.addAnyway}
            </button>
          ) : null}
          <label className="field">
            <span>{t.clients.language}</span>
            <select
              value={form.locale}
              onChange={(e) => setForm({ ...form, locale: e.target.value })}
            >
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {localeCode(l)}
                </option>
              ))}
            </select>
          </label>
          {contacts ? (
            <BirthdayField
              key={client?.id ?? 'new'}
              value={form.birthday}
              onChange={(birthday) => setForm((f) => ({ ...f, birthday }))}
            />
          ) : null}
          {notes ? (
            <>
              {' '}
              <label className="field">
                <span>{t.clients.tags}</span>
                <input
                  placeholder={t.clients.tagsHint}
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                />
              </label>
              {(() => {
                const have = tagList(form.tags);
                const lower = new Set(have.map((tag) => tag.toLocaleLowerCase()));
                const offer =
                  have.length >= 10
                    ? []
                    : knownTags.filter((tag) => !lower.has(tag.toLocaleLowerCase())).slice(0, 8);
                return offer.length ? (
                  <div className="chips tag-filter" role="group" aria-label={t.clients.addTag}>
                    {offer.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setForm({ ...form, tags: [...have, tag].join(', ') })}
                      >
                        + {tag}
                      </button>
                    ))}
                  </div>
                ) : null;
              })()}
              <label className="field">
                <span>{t.clients.note}</span>
                <textarea
                  maxLength={Math.max(1000, client?.note?.length ?? 0)}
                  value={form.note}
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                />
              </label>
            </>
          ) : null}
          {client && client.marketingConsent !== null ? (
            <p className="small muted">
              {t.clients.marketing}: {client.marketingConsent ? t.actions.yes : t.actions.no}
            </p>
          ) : null}
        </fieldset>
        <button
          className="btn btn--block"
          disabled={busy}
          aria-describedby={saveError ? 'client-save-error' : undefined}
        >
          {t.common.save}
        </button>
        <FieldError id="client-save-error" text={saveError} />
      </form>
      {client ? <ClientSummary summary={client.summary} tag={tag} day={day} /> : null}
      {client ? (
        <section className="section">
          <h3>{t.clients.visits}</h3>
          {client.visits.length === 0 ? (
            <p className="small muted">{t.clients.noVisits}</p>
          ) : (
            <ul className="history">
              {client.visits.map((v) => (
                <li key={v.id}>
                  <span>
                    {v.serviceName} · {v.staffName}
                    <span className="muted"> · {t.appointment.status[v.status]}</span>
                  </span>
                  <span className="muted">{visitDate(v.start, v.locationId)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {client && client.products.purchases.length > 0 ? (
        <ClientProducts products={client.products} tag={tag} day={day} />
      ) : null}
      {client && can(session, 'manageSettings') ? (
        <ClientLoyalty orgId={orgId} customerId={client.id} />
      ) : null}
      {client && can(session, 'manageSettings') ? (
        <ClientGuard orgId={orgId} customerId={client.id} />
      ) : null}
      {client && !erasedOn && session.role === 'owner' ? (
        <ClientPrivacy orgId={orgId} client={client} onErased={() => onSaved(true)} />
      ) : null}
    </Sheet>
  );
}

/**
 * Task 21 (GDPR, owner only): download everything kept about the client, or erase the
 * personal data — visits stay in the statistics without them.
 */
function ClientPrivacy({
  orgId,
  client,
  onErased,
}: {
  orgId: string;
  client: ClientDetail;
  onErased: () => void;
}) {
  const { t } = useI18n();
  const [eraseKey] = useState(newIdempotencyKey);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * Task 780 (owner's rule: errors where the action is): a refused "Pobierz dane klienta" or
   * "Tak, usuń dane" is said under "Pobierz dane klienta" / "Usuń dane klienta", not as a box
   * above both.
   */
  const [error, setError] = useState<{ on: 'export' | 'erase'; text: string } | null>(null);
  const errorOn = (on: 'export' | 'erase') => (error?.on === on ? error.text : undefined);
  const path = `/v1/organizations/${orgId}/customers/${client.id}`;

  async function download() {
    setError(null);
    try {
      const data = await api<unknown>(`${path}/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `client-${client.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError({ on: 'export', text: errorText(t, err) });
    }
  }

  async function erase() {
    setBusy(true);
    setError(null);
    try {
      await api(`${path}/anonymize`, {
        method: 'POST',
        idempotencyKey: eraseKey,
        body: { version: client.version },
      });
      onErased();
    } catch (err) {
      setError({ on: 'erase', text: errorText(t, err) });
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <section className="section stack">
      <h3>{t.clients.privacy}</h3>
      <p className="small muted">{t.clients.privacyHint}</p>
      <button
        type="button"
        className="btn btn--quiet btn--block"
        aria-describedby={errorOn('export') ? `client-export-error-${client.id}` : undefined}
        onClick={() => void download()}
      >
        {t.clients.exportOne}
      </button>
      <FieldError id={`client-export-error-${client.id}`} text={errorOn('export')} />
      {confirming ? (
        <div className="summary" role="alertdialog" aria-label={t.clients.erase}>
          <span>{t.clients.eraseConfirm}</span>
          <div className="row">
            <button
              type="button"
              className="btn btn--quiet"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t.actions.no}
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={busy}
              onClick={() => void erase()}
            >
              {t.clients.eraseYes}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="btn btn--danger btn--block"
            aria-describedby={errorOn('erase') ? `client-erase-error-${client.id}` : undefined}
            onClick={() => {
              setError(null);
              setConfirming(true);
            }}
          >
            {t.clients.erase}
          </button>
          <FieldError id={`client-erase-error-${client.id}`} text={errorOn('erase')} />
        </>
      )}
    </section>
  );
}

/**
 * Task 98: how the client comes — counted by the server over every visit the user may see; the
 * paid sum only for owners and managers (one line per currency of the salons).
 */
function ClientSummary({
  summary,
  tag,
  day,
}: {
  summary: CustomerDetail['summary'];
  tag: string;
  day: (iso: string) => string;
}) {
  const { t } = useI18n();
  const tiles: [string, string | number][] = [
    [t.clients.summary.completed, summary.completed],
    [t.clients.summary.noShow, summary.noShow],
    [t.clients.summary.cancelledByClient, summary.cancelledByClient],
    [t.clients.summary.cancelledBySalon, summary.cancelledBySalon],
    [t.clients.summary.upcoming, summary.upcoming],
    [t.clients.summary.firstVisit, summary.firstVisitAt ? day(summary.firstVisitAt) : '—'],
    [t.clients.summary.lastVisit, summary.lastVisitAt ? day(summary.lastVisitAt) : '—'],
  ];
  // Task 250: "usually every N days" and when the client may come next.
  if (summary.rhythmDays && summary.lastVisitAt) {
    tiles.push([
      t.clients.summary.rhythm,
      fill(t.clients.summary.rhythmValue, {
        days: String(summary.rhythmDays),
        date: day(
          new Date(
            new Date(summary.lastVisitAt).getTime() + summary.rhythmDays * 86_400_000,
          ).toISOString(),
        ),
      }),
    ]);
  }
  // Task 261: what and with whom the client books most often (from two visits).
  for (const [label, fav] of [
    [t.clients.summary.favoriteService, summary.favoriteService],
    [t.clients.summary.favoriteStaff, summary.favoriteStaff],
  ] as const) {
    if (fav) {
      tiles.push([
        label,
        fill(t.clients.summary.favoriteValue, { name: fav.name, n: String(fav.visits) }),
      ]);
    }
  }
  if (summary.paid) {
    tiles.push([
      t.clients.summary.paid,
      summary.paid.length === 0
        ? '—'
        : summary.paid.map((p) => formatPrice(p.amountGrosze, p.currency, tag)).join(' + '),
    ]);
    // Task 285: what one paid visit brings on average (per currency).
    const paidVisits = summary.paid.filter((p) => p.visits > 0);
    if (paidVisits.length > 0) {
      tiles.push([
        t.clients.summary.average,
        paidVisits
          .map((p) => formatPrice(Math.round(p.amountGrosze / p.visits), p.currency, tag))
          .join(' + '),
      ]);
    }
  }
  // Task 287: tips the client left (not part of the revenue), only when there are any.
  if (summary.tips && summary.tips.length > 0) {
    tiles.push([
      t.clients.summary.tips,
      summary.tips.map((p) => formatPrice(p.amountGrosze, p.currency, tag)).join(' + '),
    ]);
  }
  // Task 307: what the client saved — coupons, the tier discount and happy hours.
  if (summary.discounts && summary.discounts.length > 0) {
    tiles.push([
      t.clients.summary.discounts,
      summary.discounts.map((p) => formatPrice(p.amountGrosze, p.currency, tag)).join(' + '),
    ]);
  }
  // Task 290: how the client usually pays (at least two paid visits with the method marked).
  if (summary.usualPayment) {
    tiles.push([
      t.clients.summary.usualPayment,
      fill(t.clients.summary.favoriteValue, {
        name: t.appointment.paymentMethods[summary.usualPayment.method],
        n: String(summary.usualPayment.visits),
      }),
    ]);
  }
  // Task 301: how the client rated the visits (the reviews of the visits counted here).
  if (summary.ratings) {
    tiles.push([
      t.clients.summary.ratings,
      fill(t.clients.summary.ratingsValue, {
        stars: new Intl.NumberFormat(tag, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }).format(summary.ratings.average),
        n: String(summary.ratings.reviews),
      }),
    ]);
  }
  return (
    <section className="section" data-testid="client-summary">
      <h3>{t.clients.summary.title}</h3>
      <div className="stats">
        {tiles.map(([label, value]) => (
          <div key={label} className="stat">
            <span className="small muted">{label}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Task 424: "Kupione produkty" — what the client bought at the visits the user may see (name and
 * price as at the sale), latest first, with what it came to in total.
 */
function ClientProducts({
  products,
  tag,
  day,
}: {
  products: CustomerDetail['products'];
  tag: string;
  day: (iso: string, appointmentId: string | null) => string;
}) {
  const { t } = useI18n();
  const total = products.totals
    .map((p) => formatPrice(p.amountGrosze, p.currency, tag))
    .join(' + ');
  return (
    <section className="section" data-testid="client-products">
      <h3>{fill(t.clients.products.title, { amount: total })}</h3>
      <ul className="history">
        {products.purchases.map((p, i) => (
          <li key={`${p.appointmentId}-${i}`}>
            <span>
              {p.quantity > 1
                ? fill(t.clients.products.row, { name: p.name, n: String(p.quantity) })
                : p.name}
              <span className="muted"> · {formatPrice(p.totalGrosze, p.currency, tag)}</span>
            </span>
            <span className="muted">{day(p.start, p.appointmentId)}</span>
          </li>
        ))}
      </ul>
      <p className="small muted">
        {fill(t.clients.products.hint, {
          n: String(products.totals.reduce((sum, p) => sum + p.quantity, 0)),
        })}
      </p>
    </section>
  );
}
