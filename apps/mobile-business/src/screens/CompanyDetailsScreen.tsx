import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, type BusinessApi, type Organization } from '../api';
import { errorText } from '../errors';
import { FormGroup, FormScrollView } from '../FormScrollView';
import type { Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText, Heading } from '../ui';
import { withNetworkTimeout } from './HistoryScreen';
import { SaveBar, useBackButton, useLeaveCheck } from './SaveBar';

const keys = ['name', 'address', 'nip', 'registryNumber'] as const;
type Key = (typeof keys)[number];
type Form = Record<Key, string>;

const formOf = (company: Organization): Form => ({
  name: company.name ?? '',
  address: company.address ?? '',
  nip: company.nip ?? '',
  registryNumber: company.registryNumber ?? '',
});
const digits = (text: string) => text.replace(/[\s-]/g, '');

/** «Данные компании»: the details the base texts need. Only the owner changes them. */
export function CompanyDetailsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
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

  const words: Record<Key, { label: string; problem: string }> = {
    name: { label: w.name, problem: w.badName },
    address: { label: w.address, problem: w.badAddress },
    nip: { label: w.nip, problem: w.badNip },
    registryNumber: { label: w.krs, problem: w.badKrs },
  };

  async function save(): Promise<boolean> {
    if (busy) return false;
    setError('');
    // A field left empty stays as it is; one that was filled in cannot be emptied (except KRS).
    const bad = changed.filter((key) => {
      const text = form[key].trim();
      if (key === 'registryNumber') return !/^(\d{10})?$/.test(digits(text));
      return key === 'nip' ? !/^\d{10}$/.test(digits(text)) : !text;
    });
    setWrong(bad);
    if (bad.length) return false;
    setBusy(true);
    try {
      const next = await withNetworkTimeout(
        api.updateOrganization(
          props.orgId,
          Object.fromEntries(
            changed.map((key) => [
              key,
              key === 'nip' || key === 'registryNumber' ? digits(form[key]) : form[key].trim(),
            ]),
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
          {keys.map((key) => {
            const { label, problem } = words[key];
            const bad = wrong.includes(key);
            return (
              <FormGroup key={key} style={styles.field}>
                <Text style={styles.label}>{label}</Text>
                {props.owner ? (
                  <TextInput
                    accessibilityLabel={label}
                    accessibilityHint={bad ? problem : undefined}
                    aria-invalid={bad}
                    aria-describedby={bad ? `company-${key}` : undefined}
                    editable={!busy}
                    maxLength={key === 'address' ? 200 : key === 'name' ? 120 : 20}
                    keyboardType={
                      key === 'nip' || key === 'registryNumber' ? 'number-pad' : undefined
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

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 12 },
  hint: { fontSize: 15, color: colors.muted },
  field: { gap: 4, marginBottom: 10 },
  label: { fontSize: 14, color: colors.muted },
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
});
