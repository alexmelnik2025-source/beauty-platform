import { useState } from 'react';
import { Text, View } from 'react-native';
import { isScheduleDate } from '../day';
import { FormField } from '../formFields';
import type { Dictionary } from '../i18n';
import { reportDays } from '../reports';
import { Button, colors } from '../ui';

type Range = { from: string; to: string };

export function ReportPeriodForm({
  initial,
  t,
  apply,
}: {
  initial: Range;
  t: Dictionary;
  apply: (range: Range) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const length = reportDays(draft.from, draft.to);
  const validRange = length >= 1 && length <= 366;
  const error = (key: keyof Range) =>
    !isScheduleDate(draft[key])
      ? t.reports.badDate
      : key === 'to' && isScheduleDate(draft.from) && !validRange
        ? t.reports.badRange
        : undefined;
  return (
    <View style={{ gap: 8 }}>
      {(['from', 'to'] as const).map((key) => (
        <View key={key}>
          <Text>{t.schedule[key]}</Text>
          <FormField
            accessibilityLabel={t.schedule[key]}
            value={draft[key]}
            placeholder="YYYY-MM-DD"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(value) => setDraft((previous) => ({ ...previous, [key]: value.trim() }))}
            submitAttempt={attempt}
            error={attempt ? error(key) : undefined}
            style={{
              fontSize: 16,
              paddingHorizontal: 12,
              borderRadius: 12,
              borderColor: colors.line,
              borderWidth: 1,
              backgroundColor: colors.card,
              color: colors.ink,
            }}
          />
        </View>
      ))}
      <Button
        label={t.reports.showReport}
        // Keep the Button guard through the current event even for a synchronous apply.
        busy={false}
        onPress={() => {
          setAttempt((n) => n + 1);
          if (validRange) apply(draft);
        }}
      />
    </View>
  );
}
