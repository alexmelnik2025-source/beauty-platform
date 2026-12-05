import { FormField } from '../formFields';
import { useFormDraft } from '../formDrafts';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BusinessApi, LoyaltyProgram } from '../api';
import {
  earnRows,
  earnServices,
  earnToSave,
  type EarnRulesSave,
  type EarnRows,
  type EarnService,
} from '../earnRules';
import { errorText } from '../errors';
import { fill, type Dictionary } from '../i18n';
import { Button, Card, colors, ErrorText } from '../ui';
import type { SalonChoice } from './SalonsScreen';

/**
 * Task 347: "Pieczątki i punkty za usługi" in "Program lojalnościowy" (owners and managers): the
 * services with their own number in short ("Broda · 2") and "Zmień" — a field per service of this
 * salon (empty = the general rule, 0 = nothing). Saved as the whole list of this salon.
 */
export function EarnRulesSection(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  program: LoyaltyProgram;
  /** Active services of this salon. */
  services: EarnService[];
  onSaved: (program: LoyaltyProgram) => void;
}) {
  const { api, t, salon, program } = props;
  const l = t.loyalty;
  const [changes, setChanges] = useFormDraft<EarnRows | null>('loyaltyEarn.rows', null);
  const [invalidService, setInvalidService] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const services = earnServices(program, salon.locationId, props.services);
  const defaults = earnRows(program, salon.locationId);
  const rows =
    changes &&
    Object.fromEntries(services.map(({ id }) => [id, changes[id] ?? defaults[id] ?? '']));
  const unit = '%';

  async function save() {
    if (!rows) return;
    const checked = checkEarnRows(rows, services);
    setInvalidService(null);
    if ('invalidId' in checked) return setInvalidService(checked.invalidId);
    setBusy(true);
    setNote(null);
    try {
      props.onSaved(await api.saveLoyaltyEarnRules(salon.orgId, salon.locationId, checked.save));
      setChanges((current) => (current === changes ? null : current));
      setNote({ text: l.earnSaved, bad: false });
    } catch (e) {
      setNote({ text: errorText(e, t), bad: true });
    } finally {
      setBusy(false);
    }
  }

  const message = note ? (
    note.bad ? (
      <ErrorText>{note.text}</ErrorText>
    ) : (
      <Text role="status" style={styles.info}>
        {note.text}
      </Text>
    )
  ) : null;

  if (services.length === 0) {
    return (
      <Card>
        <Text style={styles.muted}>{l.noServices}</Text>
      </Card>
    );
  }

  if (!rows) {
    const own = services.filter(({ id }) => defaults[id] !== undefined);
    return (
      <Card>
        <Text style={styles.muted}>{l.earnHint}</Text>
        {own.length === 0 ? (
          <Text style={styles.text}>{l.earnNone}</Text>
        ) : (
          own.map((s) => (
            <Text key={s.id} style={styles.text}>
              {fill(l.earnLine, { service: s.name, count: defaults[s.id]!, unit })}
            </Text>
          ))
        )}
        {message}
        <Button
          kind="secondary"
          label={l.earnChange}
          onPress={() => {
            setNote(null);
            setInvalidService(null);
            setChanges({});
          }}
        />
      </Card>
    );
  }

  return (
    <Card>
      <Text style={styles.muted}>{l.earnHint}</Text>
      {services.map((s) => (
        <View key={s.id} style={styles.item}>
          <Text style={styles.text}>{s.name}</Text>
          <FormField
            error={invalidService === s.id ? fill(l.earnProblem, { service: s.name }) : undefined}
            accessibilityLabel={fill(l.earnField, { service: s.name, unit })}
            placeholder={l.earnGeneral}
            placeholderTextColor={colors.placeholder}
            value={rows[s.id] ?? ''}
            onChangeText={(value) => {
              if (invalidService === s.id) setInvalidService(null);
              setChanges((draft) => draft && { ...draft, [s.id]: value });
            }}
            keyboardType="number-pad"
            style={styles.input}
          />
        </View>
      ))}
      {message}
      <View style={styles.row}>
        <Button label={l.earnSave} busy={busy} onPress={save} />
        <Button
          kind="secondary"
          label={l.cancel}
          disabled={busy}
          onPress={() => {
            setNote(null);
            setChanges(null);
          }}
        />
      </View>
    </Card>
  );
}

/** Keep the field identity even when two services share a name. */
export function checkEarnRows(
  rows: EarnRows,
  services: EarnService[],
): { invalidId: string } | { save: EarnRulesSave } {
  const save: EarnRulesSave = { rules: [] };
  for (const service of services) {
    const value = (rows[service.id] ?? '').trim();
    if (/\s/.test(value)) return { invalidId: service.id };
    const checked = earnToSave({ [service.id]: value }, [service]);
    if (!checked.ok) return { invalidId: service.id };
    save.rules.push(...checked.save.rules);
  }
  return { save };
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  item: { gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  info: { color: '#2e7d32', fontSize: 15 },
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
});
