import { useId } from 'react';
import { Text, View } from 'react-native';
import { clockText } from '../american';
import type { Locale } from '../api';
import { handyFirst, handyWords } from '../handyTimes';
import { themedStyles } from '../theme';
import { Card, colors, Pressable } from '../ui';
import { useSalonValue, type SalonDraft } from './SalonDraft';

/** An invented day for "Tak widzi klient". */
const example = [
  { time: '11:00', handy: true },
  { time: '15:00', handy: true },
  { time: '15:15' },
  { time: '15:30' },
  { time: '15:45' },
  { time: '16:00', handy: true },
  { time: '16:15' },
  { time: '16:30' },
  { time: '16:45' },
  { time: '17:00' },
];

/** "Podpowiadanie godzin": every free time alike, or the ones that leave no gap first. */
export function HandyTimesSection({ draft, locale }: { draft: SalonDraft; locale: Locale }) {
  const hintId = useId();
  const w = handyWords[locale];
  const first = useSalonValue(draft, () => draft.values.handyTimesFirst);
  const split = first ? handyFirst(example) : null;
  const groups = split
    ? [
        { title: w.recommended, times: split.recommended },
        { title: w.other, times: split.other },
      ]
    : [{ title: '', times: example }];
  return (
    <>
      <Card>
        <View accessibilityRole="radiogroup" accessibilityLabel={w.title}>
          {(
            [
              [false, w.equal, w.equalHint],
              [true, w.handy, w.handyHint],
            ] as const
          ).map(([value, label, hint]) => {
            const checked = first === value;
            return (
              <Pressable
                key={label}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityHint={hint}
                aria-describedby={`${hintId}-${value}`}
                aria-checked={checked}
                accessibilityState={{ checked }}
                onPress={() => draft.change('handyTimesFirst', value)}
                style={[s.option, value && s.line]}
              >
                <View style={s.words}>
                  <Text style={s.label}>{label}</Text>
                  <Text nativeID={`${hintId}-${value}`} style={s.hint}>
                    {hint}
                  </Text>
                </View>
                <View aria-hidden style={[s.box, checked && s.on]}>
                  {checked ? <Text style={s.tick}>✓</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Text role="heading" aria-level={2} style={s.title}>
        {w.preview}
      </Text>
      <Card>
        {groups.map((group) => (
          <View key={group.title} style={{ gap: 8 }}>
            {group.title ? <Text style={s.label}>{group.title}</Text> : null}
            <View style={s.times}>
              {group.times.map(({ time }) => (
                <View key={time} style={s.time}>
                  <Text style={s.clock}>{clockText(time)}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
      </Card>
    </>
  );
}

const s = themedStyles(() => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  words: { flex: 1, minWidth: 0, gap: 2 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  on: { borderColor: colors.accent, backgroundColor: colors.accent },
  tick: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
  label: { fontSize: 16, fontWeight: '700', color: colors.ink },
  hint: { fontSize: 14, color: colors.muted },
  title: { fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 8 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: {
    minHeight: 40,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    paddingHorizontal: 14,
  },
  clock: { fontSize: 15, fontWeight: '600', color: colors.ink },
}));
