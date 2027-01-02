import { cityLine } from '../american';
import { usPhone } from '../phone';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { BusinessApi, LegalTemplates, Locale, Location, Organization } from '../api';
import { errorText } from '../errors';
import { FormGroup, FormScrollView } from '../FormScrollView';
import { fill, type Dictionary } from '../i18n';
import { legalBlocks, markValues } from '../legalText';
import { LEGAL_KEYS, placeholders, type LegalKey } from '../salon';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { CompanyDetailsScreen } from './CompanyDetailsScreen';
import { companyNumberWords } from './companyNumberWords';
import { withNetworkTimeout } from './HistoryScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import { useSalonValue, type SalonDraft } from './SalonDraft';
import type { SalonChoice } from './SalonsScreen';
import { themedStyles } from '../theme';

type Page = { kind: 'list' } | { kind: 'company' } | { kind: 'text' | 'edit'; key: LegalKey };

/**
 * «Правила и данные клиентов» (owner 01.01.2027): a Polish salon starts with ready texts that
 * follow its details and booking rules; it writes its own only when it wants to. An empty own
 * text means the base one. Elsewhere there is no ready text: the salon writes both, and may start
 * from the template.
 */
export function LegalScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  location: Location;
  draft: SalonDraft;
  busy: boolean;
  error: string;
  info: string;
  /** Online booking was refused because the texts are not complete. */
  blocked: boolean;
  save: () => Promise<boolean>;
  onBack: () => void;
}) {
  const { api, t, salon, location, draft, busy } = props;
  const w = t.settings.legal;
  const base = location.country === 'PL';
  // Nothing ready is offered in the USA: the template is Polish law.
  const template = location.country !== 'US';
  const values = useSalonValue(draft, () => draft.values);
  const [page, setPage] = useState<Page>({ kind: 'list' });
  const [templates, setTemplates] = useState<LegalTemplates | null>(null);
  const [company, setCompany] = useState<Organization | null>(null);
  const [loadError, setLoadError] = useState('');
  const active = useRef(true);

  const reads = useRef(0);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setLoadError('');
    try {
      const [texts, org] = await withNetworkTimeout(
        Promise.all([
          api.legalTemplates(salon.orgId, salon.locationId),
          api.organization(salon.orgId),
        ]),
      );
      if (!active.current || read !== reads.current) return;
      setTemplates(texts);
      setCompany(org);
    } catch (e) {
      if (active.current && read === reads.current)
        setLoadError(errorText(e, t) || t.error.network);
    }
  }, [api, salon, t]);
  // The base text follows the booking rules, so it is read again after every save.
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
    };
  }, [load, location.version]);

  const key = page.kind === 'text' || page.kind === 'edit' ? page.key : null;
  const dirty = draft.changedIn(LEGAL_KEYS);
  const check = useLeaveCheck({
    t,
    dirty,
    what: key ? t.settings.changed[key] : '',
    busy,
    save: props.save,
    discard: () => draft.revert(LEGAL_KEYS),
  });
  function back() {
    if (page.kind === 'list') props.onBack();
    else if (page.kind === 'edit') check.leave(() => setPage({ kind: 'text', key: page.key }));
    else setPage({ kind: 'list' });
  }
  useBackButton(back, page.kind !== 'company');

  if (page.kind === 'company' && company)
    return (
      <CompanyDetailsScreen
        api={api}
        t={t}
        locale={props.locale}
        orgId={salon.orgId}
        owner={salon.role === 'owner'}
        company={company}
        noContact={base && !!templates?.missing.includes('{KONTAKT}')}
        onSaved={(next) => {
          setCompany(next);
          void load();
          setPage({ kind: 'list' });
        }}
        onBack={() => setPage({ kind: 'list' })}
      />
    );

  const missing = templates?.missing ?? [];
  const titles = { bookingTerms: w.terms, privacyPolicy: w.privacy };
  const hints = { bookingTerms: w.termsHint, privacyPolicy: w.privacyHint };
  const numbers = companyNumberWords[props.locale];
  const companyHint =
    !company || company.country === 'PL'
      ? w.companyHint
      : company.country === 'US'
        ? numbers.hintEin
        : numbers.hintVat;
  const shown = key ? values[key].trim() || (base ? (templates?.[key] ?? '') : '') : '';
  const own = key ? !!values[key].trim() : false;
  const notice = !props.blocked
    ? ''
    : base
      ? missing.length
        ? w.needCompany
        : ''
      : LEGAL_KEYS.some((item) => !values[item].trim())
        ? w.needTexts
        : '';
  const filled = company && [
    company.name,
    company.address,
    company.nip,
    company.registryNumber && `KRS ${company.registryNumber}`,
    location.name,
    `${location.addressLine}, ${cityLine(location)}`,
    location.phone && usPhone(location.phone),
    location.email,
  ];

  return (
    <View style={{ flex: 1 }}>
      <FormScrollView
        key={page.kind + (key ?? '')}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flexDirection: 'row' }}>
          <Button
            kind="link"
            label={`‹ ${key ? t.settings.back : t.navigation.settings}`}
            disabled={busy}
            onPress={back}
          />
        </View>
        <Heading>{key ? titles[key] : w.title}</Heading>
        {key ? null : <Text style={styles.hint}>{base ? w.hint : w.hintOwn}</Text>}
        {notice ? (
          <Text role="alert" style={styles.note}>
            {notice}
          </Text>
        ) : null}
        {!base && template ? (
          <Text role="note" style={styles.note}>
            {t.salonCountry.polishText}
          </Text>
        ) : null}
        {props.error && page.kind !== 'edit' ? <ErrorText>{props.error}</ErrorText> : null}
        {props.info ? (
          <Text role="status" style={styles.info}>
            {props.info}
          </Text>
        ) : null}
        {loadError ? (
          <>
            <ErrorText>{loadError}</ErrorText>
            <Button kind="secondary" label={t.retry} onPress={load} />
          </>
        ) : null}
        {page.kind === 'list' ? (
          <>
            <Card>
              {LEGAL_KEYS.map((item, i) => {
                const written = !!values[item].trim();
                const pill = written ? w.own : !base ? w.write : missing.length ? '' : w.base;
                return (
                  <LegalRow
                    key={item}
                    title={titles[item]}
                    hint={hints[item]}
                    pill={base && !written && !templates ? '' : pill}
                    good={written || base}
                    divided={i > 0}
                    onPress={() => setPage({ kind: 'text', key: item })}
                  />
                );
              })}
            </Card>
            {base || (company && company.country !== 'PL') ? (
              <Card>
                <LegalRow
                  title={w.company}
                  hint={companyHint}
                  // Only the Polish base texts need the details.
                  pill={!base || !templates ? '' : missing.length ? w.fillIn : w.filled}
                  good={!missing.length}
                  disabled={!company}
                  onPress={() => setPage({ kind: 'company' })}
                />
              </Card>
            ) : null}
          </>
        ) : page.kind === 'edit' && key ? (
          <LegalEditor
            key={key}
            label={titles[key]}
            start={shown}
            busy={busy}
            onChange={(text) => {
              const same = base && !draftSaved(location, key) && text === templates?.[key];
              draft.change(key, same ? '' : text);
            }}
            gaps={w.gaps}
            restore={
              templates && template
                ? { label: base ? w.restore : t.salon.useTemplate, text: templates[key] }
                : undefined
            }
            // A template outside Poland never replaces what the salon has already written.
            onlyEmpty={!base}
            onRestore={() => draft.change(key, base ? '' : (templates?.[key] ?? ''))}
          />
        ) : shown ? (
          <Card>
            {legalBlocks(shown)
              .filter((block) => own || block.kind !== 'title')
              .map((block, i) => (
                <View key={i} style={[styles.block, block.kind === 'item' && styles.item]}>
                  {block.mark ? <Text style={styles.text}>{block.mark}</Text> : null}
                  <Text
                    role={
                      block.kind === 'title' || block.kind === 'heading' ? 'heading' : undefined
                    }
                    style={[
                      styles.text,
                      block.kind === 'item' && { flex: 1 },
                      block.kind === 'heading' && styles.heading,
                      block.kind === 'title' && styles.heading,
                    ]}
                  >
                    {own || !filled
                      ? block.text
                      : markValues(block.text, filled).map((part, n) =>
                          part.filled ? (
                            <Text key={n} style={styles.filled}>
                              {part.text}
                            </Text>
                          ) : (
                            part.text
                          ),
                        )}
                  </Text>
                </View>
              ))}
          </Card>
        ) : loadError || (base && !templates) ? null : (
          <Text style={styles.hint}>{w.write}</Text>
        )}
      </FormScrollView>
      {page.kind === 'text' && (shown || !base) ? (
        <View style={styles.foot}>
          <Button
            kind="secondary"
            label={shown ? w.edit : w.write}
            onPress={() => setPage({ kind: 'edit', key: page.key })}
          />
        </View>
      ) : null}
      {page.kind === 'edit' && dirty ? (
        <SaveBar
          label={t.settings.save}
          busy={busy}
          error={props.error}
          onSave={async () => {
            if (await props.save()) setPage({ kind: 'text', key: page.key });
          }}
        />
      ) : props.blocked && page.kind === 'list' && !notice ? (
        <SaveBar label={t.settings.save} busy={busy} onSave={props.save} />
      ) : null}
      {check.sheet}
    </View>
  );
}

const draftSaved = (location: Location, key: LegalKey) => !!location[key]?.trim();

function LegalEditor(props: {
  label: string;
  start: string;
  busy: boolean;
  gaps: string;
  restore?: { label: string; text: string };
  onlyEmpty: boolean;
  onChange: (text: string) => void;
  onRestore: () => void;
}) {
  const [text, setText] = useState(props.start);
  const gaps = placeholders(text).join(', ');
  const restore = props.restore;
  return (
    <>
      <FormGroup>
        <TextInput
          accessibilityLabel={props.label}
          multiline
          editable={!props.busy}
          maxLength={50_000}
          value={text}
          onChangeText={(next) => {
            setText(next);
            props.onChange(next);
          }}
          style={styles.editor}
        />
      </FormGroup>
      {gaps ? (
        <Text role="status" style={styles.hint}>
          {fill(props.gaps, { list: gaps })}
        </Text>
      ) : null}
      {restore && text !== restore.text && !(props.onlyEmpty && text.trim()) ? (
        <Button
          kind="link"
          label={restore.label}
          disabled={props.busy}
          onPress={() => {
            setText(restore.text);
            props.onRestore();
          }}
        />
      ) : null}
    </>
  );
}

function LegalRow(props: {
  title: string;
  hint: string;
  pill: string;
  good: boolean;
  divided?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.pill].filter(Boolean).join(': ')}
      accessibilityHint={props.hint}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[styles.row, props.divided && styles.divided]}
    >
      <View style={styles.words}>
        <Text style={styles.title}>{props.title}</Text>
        <Text style={styles.small}>{props.hint}</Text>
        {props.pill ? (
          <View style={[styles.pill, !props.good && { backgroundColor: colors.visitWaiting }]}>
            <Text style={[styles.pillText, !props.good && { color: colors.waitingText }]}>
              {props.pill}
            </Text>
          </View>
        ) : null}
      </View>
      <Text aria-hidden style={styles.arrow}>
        ›
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  hint: { fontSize: 15, color: colors.muted },
  info: { fontSize: 15, color: colors.ink },
  note: {
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.soft,
    borderRadius: 12,
    padding: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  divided: { borderTopWidth: 1, borderTopColor: colors.line },
  words: { flex: 1, minWidth: 0, gap: 3 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  small: { fontSize: 14, color: colors.muted },
  arrow: { fontSize: 22, color: colors.muted },
  pill: {
    alignSelf: 'flex-start',
    marginTop: 5,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
    backgroundColor: colors.successSoft,
  },
  pillText: { fontSize: 13, fontWeight: '700', color: colors.success },
  block: { marginBottom: 4 },
  item: { flexDirection: 'row', gap: 6 },
  text: { fontSize: 15, lineHeight: 23, color: colors.ink },
  heading: { fontSize: 16, fontWeight: '700', marginTop: 8 },
  filled: { backgroundColor: colors.marked },
  foot: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 14 },
  editor: {
    minHeight: 320,
    maxHeight: 520,
    minWidth: 0,
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 16,
    padding: 14,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink,
    backgroundColor: colors.card,
    textAlignVertical: 'top',
  },
}));
