import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Locale, type Organization } from '../api';
import { errorText } from '../errors';
import { FormGroup, FormScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { companyNumberFields } from './companyNumberFields';
import { withNetworkTimeout } from './HistoryScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';
import { themedStyles } from '../theme';

const keys = ['name', 'address', 'nip', 'registryNumber'] as const;
type Key = (typeof keys)[number];
type Form = Record<Key, string>;

const formOf = (company: Organization): Form => ({
  name: company.name ?? '',
  address: company.address ?? '',
  nip: company.nip ?? '',
  registryNumber: company.registryNumber ?? '',
});

/**
 * «Данные компании»: the details the base texts need. Only the owner changes them. The numbers
 * follow the country the company is registered in, which can differ from the salon's.
 */
export function CompanyDetailsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  orgId: string;
  owner: boolean;
  company: Organization;
  /** The salon has neither a phone nor an e-mail, which the texts need too. */
  noContact: boolean;
  onSaved: (company: Organization) => void;
  onBack: () => void;
}) {
  const { api, t, company } = props;
  const w = t.settings.legal;
  const saved = formOf(company);
  const [edits, setEdits] = useState<Partial<Form>>({});
  const form = { ...saved, ...edits };
  const changed = keys.filter((key) => form[key].trim() !== saved[key]);
  const [wrong, setWrong] = useState<Key[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const polish = company.country === 'PL';
  const numbers = companyNumberFields(company.country, props.locale, w);
  const shown = keys.filter((key) => key !== 'registryNumber' || numbers.registryNumber);
  const numberOf = (key: Key) =>
    key === 'nip' || key === 'registryNumber' ? numbers[key] : undefined;
  const checked = (key: Key) => numberOf(key)?.check(form[key]);
  const isSsn = (key: Key) => {
    const check = checked(key);
    return !!check && 'problem' in check && check.problem === 'ssn';
  };
  const words: Partial<Record<Key, { label: string; problem: string; hint?: string }>> = {
    name: { label: w.name, problem: w.badName },
    address: { label: w.address, problem: w.badAddress },
    ...numbers,
  };

  async function save(): Promise<boolean> {
    if (busy) return false;
    setError('');
    // A field left empty stays as it is; one that was filled in cannot be emptied, except a
    // number the country does not ask for.
    const bad = changed.filter((key) => {
      const check = checked(key);
      return check ? 'problem' in check : !form[key].trim();
    });
    setWrong(bad);
    if (bad.length) return false;
    setBusy(true);
    try {
      const next = await withNetworkTimeout(
        api.updateOrganization(
          props.orgId,
          Object.fromEntries(
            changed.map((key) => {
              const check = checked(key);
              return [key, check && 'value' in check ? (check.value ?? '') : form[key].trim()];
            }),
          ),
        ),
      );
      if (!active.current) return false;
      setEdits({});
      props.onSaved(next);
      return true;
    } catch (e) {
      if (!active.current) return false;
      const refused =
        e instanceof ApiError
          ? keys.filter((key) => e.details.some((detail) => detail.path === key))
          : [];
      if (refused.length) setWrong(refused);
      else setError(errorText(e, t) || t.error.network);
      return false;
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const check = useLeaveCheck({
    t,
    dirty: changed.length > 0,
    what: t.settings.changed.company,
    busy,
    save,
    discard: () => setEdits({}),
  });
  const back = () => check.leave(props.onBack);
  useBackButton(back);

  return (
    <View style={{ flex: 1 }}>
      <FormScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row' }}>
          <Button kind="link" label={`‹ ${t.settings.back}`} disabled={busy} onPress={back} />
        </View>
        <Heading>{w.company}</Heading>
        {props.owner ? null : <Text style={styles.hint}>{w.ownerOnly}</Text>}
        <Card>
          {shown.map((key) => {
            const { label, problem: usual, hint } = words[key]!;
            // A Social Security number is refused with the hint itself.
            const problem = hint && isSsn(key) ? hint : usual;
            const bad = wrong.includes(key);
            return (
              <FormGroup key={key} style={styles.field}>
                <Text style={styles.label}>{label}</Text>
                {props.owner ? (
                  <TextInput
                    accessibilityLabel={label}
                    accessibilityHint={bad ? problem : hint}
                    autoCapitalize={numberOf(key) && !polish ? 'characters' : undefined}
                    aria-invalid={bad}
                    aria-describedby={bad ? `company-${key}` : undefined}
                    editable={!busy}
                    maxLength={key === 'address' ? 200 : key === 'name' ? 120 : polish ? 20 : 30}
                    keyboardType={
                      numberOf(key) && polish
                        ? 'number-pad'
                        : key === 'nip' && company.country === 'US'
                          ? 'numbers-and-punctuation'
                          : undefined
                    }
                    value={form[key]}
                    onChangeText={(text) => {
                      setEdits((current) => ({ ...current, [key]: text }));
                      setWrong((list) => list.filter((item) => item !== key));
                      setError('');
                    }}
                    style={[styles.input, bad && { borderColor: colors.danger }]}
                  />
                ) : (
                  <Text style={styles.value}>{form[key] || '—'}</Text>
                )}
                {hint && !(bad && problem === hint) ? (
                  <Text style={styles.small}>{hint}</Text>
                ) : null}
                {bad ? <ErrorText nativeID={`company-${key}`}>! {problem}</ErrorText> : null}
              </FormGroup>
            );
          })}
        </Card>
        {props.noContact ? <Text style={styles.hint}>{w.contact}</Text> : null}
      </FormScrollView>
      {changed.length ? (
        <SaveBar label={t.settings.save} busy={busy} error={error} onSave={save} />
      ) : null}
      {check.sheet}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, gap: 12 },
  hint: { fontSize: 15, color: colors.muted },
  field: { gap: 4, marginBottom: 10 },
  label: { fontSize: 14, color: colors.muted },
  small: { fontSize: 13, color: colors.muted },
  value: { fontSize: 16, color: colors.ink },
  input: {
    minHeight: 50,
    minWidth: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.ink,
  },
}));
