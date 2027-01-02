import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { BusinessApi, Locale, StaffList } from '../api';
import { errorText } from '../errors';
import { FormScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { languageNames } from '../languageNames';
import {
  findLanguages,
  nativeName,
  saveLanguages,
  SPOKEN,
  toggleLanguage,
  type SpokenLanguage,
} from '../profile';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Page = { kind: 'list' } | { kind: 'add' } | { kind: 'language'; code: SpokenLanguage };

const speaks = (person: StaffList[number], code: SpokenLanguage) =>
  Array.isArray(person.languages) && person.languages.includes(code);

/**
 * «Языки в салоне» (owner 01.01.2027): a salon speaks the languages its specialists speak, so a
 * language is added by ticking who speaks it. The same list as in the specialist's own card.
 */
export function SalonLanguagesScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  title: string;
  onBack: () => void;
}) {
  const { api, t, locale, salon } = props;
  const w = t.settings.languages;
  const [staff, setStaff] = useState<StaffList | null>(null);
  const [view, setView] = useState<Page>({ kind: 'list' });
  const [typed, setTyped] = useState('');
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(true);

  const read = useCallback(async () => {
    const list = await withNetworkTimeout(api.staff(salon.orgId, salon.locationId));
    if (!Array.isArray(list)) throw new TypeError('Incomplete staff list');
    return list.filter((person) => person?.active);
  }, [api, salon]);
  const load = useCallback(async () => {
    setError('');
    try {
      const list = await read();
      if (active.current) setStaff(list);
    } catch (e) {
      if (active.current) setError(errorText(e, t) || t.error.network);
    }
  }, [read, t]);
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
    };
  }, [load]);

  const code = view.kind === 'language' ? view.code : null;
  const changed =
    code && staff
      ? staff.filter((p) => edits[p.id] !== undefined && edits[p.id] !== speaks(p, code))
      : [];

  function open(next: Page) {
    setView(next);
    setEdits({});
    setTyped('');
    setError('');
    setInfo('');
  }

  async function save(): Promise<boolean> {
    if (!code || busy) return false;
    setBusy(true);
    setError('');
    try {
      // The specialist may have changed the other languages meanwhile: add to what is there now.
      const fresh = await read();
      const wanted = changed.map((person) => person.id);
      let list = fresh;
      if (active.current) setStaff(fresh);
      for (const person of fresh) {
        if (!wanted.includes(person.id) || edits[person.id] === speaks(person, code)) continue;
        const saved = await saveLanguages(
          api,
          salon.orgId,
          salon.locationId,
          person.id,
          toggleLanguage(person.languages, code),
        );
        list = list.map((item) =>
          item.id === person.id ? { ...item, languages: saved.languages } : item,
        );
        if (active.current) setStaff(list);
      }
      if (!active.current) return false;
      open({ kind: 'list' });
      setInfo(t.salon.saved);
      return true;
    } catch (e) {
      if (active.current) setError(errorText(e, t) || t.error.network);
      return false;
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const check = useLeaveCheck({
    t,
    dirty: changed.length > 0,
    what: t.settings.changed.languages,
    busy,
    save,
    discard: () => setEdits({}),
  });
  const back = () => {
    if (view.kind === 'list') props.onBack();
    else check.leave(() => setView((now) => (now === view ? { kind: 'list' } : now)));
  };
  useBackButton(back);

  const language = SPOKEN.find((item) => item.code === code);
  const used = (staff ?? []).flatMap((person) =>
    Array.isArray(person.languages) ? person.languages : [],
  );
  const title =
    view.kind === 'list'
      ? props.title
      : language
        ? `${language.flag} ${nativeName(language.name)}`
        : w.add;

  return (
    <View style={styles.page}>
      <FormScrollView
        key={view.kind + (code ?? '')}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.back}>
          <Button
            kind="link"
            label={`‹ ${view.kind === 'list' ? t.navigation.settings : props.title}`}
            disabled={busy}
            onPress={back}
          />
        </View>
        <Heading>{title}</Heading>
        {view.kind === 'add' ? null : (
          <Text style={styles.hint}>{view.kind === 'list' ? w.hint : w.who}</Text>
        )}
        {info ? (
          <Text role="status" style={styles.info}>
            {info}
          </Text>
        ) : null}
        {error && !changed.length ? <ErrorText>{error}</ErrorText> : null}
        {!staff ? (
          error ? (
            <Button label={t.retry} onPress={load} />
          ) : (
            <Text role="status" style={styles.hint}>
              {t.loading}
            </Text>
          )
        ) : view.kind === 'list' ? (
          <Card>
            {SPOKEN.filter((item) => used.includes(item.code)).map((item) => {
              const names = staff
                .filter((person) => speaks(person, item.code))
                .map((person) => person.displayName)
                .join(', ');
              return (
                <LanguageRow
                  key={item.code}
                  flag={item.flag}
                  name={nativeName(item.name)}
                  hint={names}
                  arrow
                  onPress={() => open({ kind: 'language', code: item.code })}
                />
              );
            })}
            {staff.length ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={w.add}
                onPress={() => open({ kind: 'add' })}
                style={styles.add}
              >
                <Text style={styles.name}>+ {w.add}</Text>
              </Pressable>
            ) : (
              <Text style={styles.hint}>{w.nobody}</Text>
            )}
          </Card>
        ) : view.kind === 'add' ? (
          <AddLanguage
            t={t}
            locale={locale}
            typed={typed}
            onType={setTyped}
            used={used}
            onPick={(next) => open({ kind: 'language', code: next })}
          />
        ) : (
          <Card>
            {staff.map((person, i) => {
              const on = edits[person.id] ?? speaks(person, view.code);
              return (
                <Pressable
                  key={person.id}
                  accessibilityRole="checkbox"
                  accessibilityLabel={person.displayName}
                  accessibilityState={{ checked: on, disabled: busy }}
                  aria-checked={on}
                  disabled={busy}
                  onPress={() => setEdits((current) => ({ ...current, [person.id]: !on }))}
                  style={[styles.row, i > 0 && styles.divided]}
                >
                  <View aria-hidden style={styles.avatar}>
                    <Text style={styles.name}>
                      {Array.from(person.displayName.trim())[0]?.toLocaleUpperCase() ?? '·'}
                    </Text>
                  </View>
                  <Text style={[styles.name, { flex: 1 }]}>{person.displayName}</Text>
                  <View aria-hidden style={[styles.box, on && styles.boxOn]}>
                    <Text style={styles.tick}>{on ? '✓' : ''}</Text>
                  </View>
                </Pressable>
              );
            })}
          </Card>
        )}
      </FormScrollView>
      {changed.length ? (
        <SaveBar label={t.settings.save} busy={busy} error={error} onSave={save} />
      ) : null}
      {check.sheet}
    </View>
  );
}

function AddLanguage(props: {
  t: Dictionary;
  locale: Locale;
  typed: string;
  onType: (text: string) => void;
  used: SpokenLanguage[];
  onPick: (code: SpokenLanguage) => void;
}) {
  const w = props.t.settings.languages;
  const found = findLanguages(props.typed, props.locale).filter(
    (item) => !props.used.includes(item.code),
  );
  return (
    <>
      <TextInput
        accessibilityLabel={w.search}
        placeholder={w.search}
        placeholderTextColor={colors.placeholder}
        autoCorrect={false}
        value={props.typed}
        onChangeText={props.onType}
        style={styles.search}
      />
      <Card>
        {found.length ? (
          found.map((item, i) => (
            <LanguageRow
              key={item.code}
              flag={item.flag}
              name={nativeName(item.name)}
              hint={languageNames[props.locale][item.code]}
              first={i === 0}
              onPress={() => props.onPick(item.code)}
            />
          ))
        ) : (
          <Text role="status" style={styles.hint}>
            {w.none}
          </Text>
        )}
      </Card>
    </>
  );
}

function LanguageRow(props: {
  flag: string;
  name: string;
  hint: string;
  arrow?: boolean;
  first?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.name}: ${props.hint}`}
      onPress={props.onPress}
      style={[
        styles.row,
        !props.first && !props.arrow && styles.divided,
        props.arrow && styles.under,
      ]}
    >
      <Text aria-hidden style={[{ color: colors.text }, styles.flag]}>
        {props.flag}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.name}>{props.name}</Text>
        <Text style={styles.small}>{props.hint}</Text>
      </View>
      {props.arrow ? (
        <Text aria-hidden style={styles.arrow}>
          ›
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  page: { flex: 1 },
  screen: { padding: 20, gap: 12 },
  back: { flexDirection: 'row' },
  hint: { fontSize: 15, color: colors.muted },
  info: { fontSize: 15, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingVertical: 8 },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  under: { borderBottomWidth: 1, borderBottomColor: colors.line },
  flag: { fontSize: 30 },
  // Arabic and Hebrew names stay next to their flag.
  name: { fontSize: 16, fontWeight: '700', color: colors.ink, textAlign: 'left' },
  small: { fontSize: 14, color: colors.muted },
  arrow: { fontSize: 22, color: colors.muted },
  add: { minHeight: 48, justifyContent: 'center' },
  search: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  box: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.onAccent },
}));
