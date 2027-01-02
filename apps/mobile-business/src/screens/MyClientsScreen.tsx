import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, Locale, MyClientList } from '../api';
import { ClientRead } from '../clients';
import { shortDay } from '../day';
import { errorText } from '../errors';
import { FormField } from '../formFields';
import { FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { Button, colors, ErrorText, Heading, LoadingCards, Pressable } from '../ui';
import { visitCount } from './calendarHeaderWords';
import { ClientScreen } from './ClientScreen';
import type { NewVisitPreset } from '../waitlist';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

const PAGE = 30;
type Row = MyClientList['items'][number];

type ClientPage = { search: string; total: number; rows: Row[]; offset: number };

/** «Мои клиенты»: who came to the signed-in specialist; a tap opens the client's card. */
type Props = {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  /** N11: "Powtórz" on the photos of a client. */
  onBookAgain?: (preset: NewVisitPreset) => void;
  onBack: () => void;
};

export function MyClientsScreen(props: Props) {
  const { orgId, locationId } = props.salon;
  // A different API can represent another specialist at the same location.
  const [scope, setScope] = useState({ api: props.api, revision: 0 });
  if (scope.api !== props.api) {
    setScope({ api: props.api, revision: scope.revision + 1 });
  }
  return <MyClientsList key={JSON.stringify([orgId, locationId, scope.revision])} {...props} />;
}

function MyClientsList(props: Props) {
  const { api, t, locale, salon, timeZone, onBack } = props;
  const s = t.mySpace;
  const [query, setQuery] = useState('');
  const [pageState, setList] = useState<ClientPage | null>(null);
  const [failure, setFailure] = useState<{ search: string; cause: unknown } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pages] = useState(() => new ClientRead());
  const asked = useRef<string | null>(null);

  const pending = useRef<string | null>(null);
  const read = useCallback(
    (search: string, previous?: ClientPage | null) => {
      if (pending.current === search) return;
      const offset = previous?.offset ?? 0;
      pages.run(
        (signal) => {
          asked.current = search;
          pending.current = search;
          setFailure(null);
          if (previous) setMoreBusy(true);
          else {
            setMoreBusy(false);
            setList(null);
          }
          return api.myClients(
            salon.orgId,
            salon.locationId,
            { search, limit: PAGE, offset },
            signal,
          );
        },
        (page) => {
          pending.current = null;
          setMoreBusy(false);
          if (
            !Number.isSafeInteger(page?.total) ||
            page.total < 0 ||
            !Array.isArray(page.items) ||
            page.items.some(
              (row) =>
                typeof row?.id !== 'string' ||
                !row.id.trim() ||
                typeof row.name !== 'string' ||
                !row.name.trim() ||
                !Number.isSafeInteger(row.visits) ||
                row.visits < 0 ||
                typeof row.lastVisitAt !== 'string' ||
                !Number.isFinite(Date.parse(row.lastVisitAt)),
            )
          ) {
            setFailure({ search, cause: null });
            return;
          }
          // A visit finished meanwhile can move a client to the next page once more.
          const rows = previous?.rows ?? [];
          const known = new Set(rows.map((row) => row.id));
          const added = page.items.filter((row) => {
            if (known.has(row.id)) return false;
            known.add(row.id);
            return true;
          });
          setList({
            search,
            total: page.total,
            // The server counts every returned row, including duplicates.
            offset: page.items.length ? offset + page.items.length : page.total,
            rows: [...rows, ...added],
          });
        },
        (cause) => {
          pending.current = null;
          setMoreBusy(false);
          setFailure({ search, cause });
        },
      );
    },
    [api, salon.orgId, salon.locationId, pages],
  );

  const text = query.trim();
  // During the debounce, only show results and retry actions for the current input.
  const list = pageState?.search === text ? pageState : null;
  const error = failure?.search === text ? errorText(failure.cause, t) || t.error.network : '';
  useEffect(() => {
    if (asked.current === text) return;
    const timer = setTimeout(() => read(text), asked.current === null ? 0 : 300);
    return () => clearTimeout(timer);
  }, [text, read]);
  useEffect(
    () => () => {
      asked.current = null;
      pending.current = null;
      pages.cancel();
    },
    [pages],
  );
  useEffect(() => {
    if (openId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, openId]);

  if (openId) {
    return (
      <ClientScreen
        api={api}
        t={t}
        locale={locale}
        salon={salon}
        id={openId}
        timeZone={timeZone}
        onBookAgain={props.onBookAgain}
        onBack={() => setOpenId(null)}
      />
    );
  }

  return (
    <FormScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.start}>
        <Button kind="link" label={`‹ ${t.navigation.more}`} onPress={onBack} />
      </View>
      <Heading>{s.myClients}</Heading>
      <FormField
        accessibilityLabel={s.clientName}
        placeholder={s.clientName}
        value={query}
        maxLength={100}
        autoCorrect={false}
        onChangeText={setQuery}
        style={styles.input}
      />
      {list?.rows.length ? (
        <>
          <Text role="heading" aria-level={2} style={styles.section}>
            {list.search ? s.found : s.all} · {list.total}
          </Text>
          <View style={styles.card}>
            {list.rows.map((row, index) => {
              const visits = visitCount(row.visits, locale);
              const last = fill(s.last, { date: shortDay(row.lastVisitAt, timeZone, locale) });
              return (
                <Pressable
                  key={row.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${row.name}, ${visits}, ${last}`}
                  onPress={() => setOpenId(row.id)}
                  style={[styles.row, index > 0 && styles.divider]}
                >
                  <View style={styles.person}>
                    <Text style={styles.name}>{row.name}</Text>
                    <Text style={styles.muted}>
                      {visits} · {last}
                    </Text>
                  </View>
                  <Text style={{ color: colors.text }} aria-hidden>
                    ›
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : list ? (
        <Text role="status" style={styles.muted}>
          {list.search ? s.nobody : s.noClients}
        </Text>
      ) : error ? null : (
        <LoadingCards label={t.loading} />
      )}
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => read(text, list)} />
        </>
      ) : list && list.offset < list.total ? (
        <Button
          kind="secondary"
          label={s.more}
          busy={moreBusy}
          onPress={() => read(list.search, list)}
        />
      ) : null}
    </FormScrollView>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 16, gap: 12 },
  start: { flexDirection: 'row' },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  section: { marginTop: 8, fontSize: 18, fontWeight: '700', color: colors.ink },
  card: {
    paddingHorizontal: 16,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 60, paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  person: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink },
  muted: { fontSize: 15, color: colors.muted },
}));
