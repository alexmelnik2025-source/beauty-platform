import { useId } from 'react';
import { Switch, Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import { SETTLEMENT_MODES } from '../settleWindow';
import { Card, colors, Pressable, switchTouchTarget } from '../ui';
import type { SalonDraft } from './SalonDraft';
import { themedStyles } from '../theme';

/** "Who settles the day": three choices and, apart from them, counting the cash. */
export function WhoSettlesSection({ draft, t }: { draft: SalonDraft; t: Dictionary }) {
  const hintId = useId();
  const w = t.accounting;
  const form = draft.values;
  const words = {
    managers: [w.managers, w.managersHint],
    reminder: [w.reminder, w.reminderHint],
    required: [w.required, w.requiredHint],
  } as const;
  return (
    <>
      <Card>
        <View accessibilityRole="radiogroup" accessibilityLabel={w.mode}>
          {SETTLEMENT_MODES.map((mode, i) => {
            const checked = form.settlementMode === mode;
            const [label, hint] = words[mode];
            return (
              <Pressable
                key={mode}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityHint={hint}
                aria-describedby={`${hintId}-${mode}`}
                aria-checked={checked}
                accessibilityState={{ checked }}
                onPress={() => draft.change('settlementMode', mode)}
                style={[s.option, i > 0 && s.line]}
              >
                <View aria-hidden style={[s.radio, checked && s.on]}>
                  {checked && <View style={s.dot} />}
                </View>
                <View style={s.words}>
                  <Text style={s.label}>{label}</Text>
                  <Text nativeID={`${hintId}-${mode}`} style={s.hint}>
                    {hint}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Text role="heading" aria-level={2} style={s.title}>
        {w.till}
      </Text>
      <Card>
        <View style={s.option}>
          <View style={s.words}>
            <Text style={s.label}>{w.count}</Text>
            <Text nativeID={hintId} style={s.hint}>
              {w.countHint}
            </Text>
          </View>
          <Switch
            style={switchTouchTarget}
            accessibilityLabel={w.count}
            accessibilityHint={w.countHint}
            aria-describedby={hintId}
            value={form.countCash}
            onValueChange={(on) => draft.change('countCash', on)}
            trackColor={{ true: colors.accent, false: colors.line }}
          />
        </View>
      </Card>
      <Text style={s.hint}>{w.auto}</Text>
    </>
  );
}

const s = themedStyles(() => ({
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10 },
  line: { borderTopWidth: 1, borderColor: colors.line },
  words: { flex: 1, gap: 2 },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  on: { borderColor: colors.accent, backgroundColor: colors.accent },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.card },
  label: { fontSize: 16, fontWeight: '700', color: colors.ink },
  hint: { fontSize: 14, color: colors.muted },
  title: { fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 8 },
}));
