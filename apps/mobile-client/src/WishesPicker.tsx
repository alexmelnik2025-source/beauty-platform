import { memo, useCallback, useLayoutEffect, useRef } from 'react';
import { Image, Text, View } from 'react-native';
import { API_URL } from './config';
import type { WishField } from './errors';
import { FieldGroup } from './FormFeedback';
import type { Dictionary } from './i18n';
import { colors, FieldInput, Pressable } from './ui';
import {
  asksWishes,
  DRINK_ICON,
  drinkChoices,
  MOOD_ICON,
  MOODS,
  NOTE_MAX,
  NO_WISHES,
  type VisitWishes,
  type WishQuestions,
} from './wishes';
import { themedStyles, useBranded, useTheme } from './theme';

/**
 * Task 80: the client's wishes — one tap per answer (a second tap clears it) and a short
 * note. Shown on the code step of the booking and in the visit card.
 */
export function WishesPicker(props: {
  t: Dictionary;
  questions: WishQuestions;
  value: VisitWishes;
  booking?: boolean;
  /** On its own page: the page has the title, and an empty note needs no counter. */
  page?: boolean;
  onChoice?: (value: VisitWishes) => void;
  invalid?: WishField;
  disabled?: boolean;
  onChange: (value: VisitWishes) => void;
}) {
  const styles = useBranded(sheet);
  const { t, questions, onChange, onChoice, booking, page, invalid, disabled } = props;
  const value = props.value ?? NO_WISHES;
  const w = t.wishStep;
  const latest = useRef({ value, onChange, onChoice });
  useLayoutEffect(() => {
    latest.current = { value, onChange, onChoice };
  }, [value, onChange, onChoice]);
  const update = useCallback((changes: Partial<VisitWishes>) => {
    const draft = { ...latest.current.value, ...changes };
    if ('drink' in changes || 'drinkId' in changes) delete draft.drinkName;
    latest.current.value = draft;
    latest.current.onChange(draft);
    if (!('note' in changes)) latest.current.onChoice?.(draft);
  }, []);
  const toggle = useCallback(
    <K extends 'mood' | 'drink'>(field: K, choice: NonNullable<VisitWishes[K]>) => {
      update({
        [field]: latest.current.value[field] === choice ? null : choice,
        ...(field === 'drink' && latest.current.value.drinkId ? { drinkId: null } : {}),
      });
    },
    [update],
  );
  if (!asksWishes(questions)) return null;
  const drinkMenu = Array.isArray(questions.drinkMenu) ? questions.drinkMenu : [];
  const seen = new Set<string>();
  const menu = drinkMenu.filter((item) => {
    if (
      typeof item?.id !== 'string' ||
      !item.id.trim() ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      seen.has(item.id)
    )
      return false;
    seen.add(item.id);
    return true;
  });
  // Keep the salon menu's precedence and the opt-out even if all its entries are incomplete.
  const drinks = drinkChoices({
    ...questions,
    drinkMenu,
    drinks: Array.isArray(questions.drinks)
      ? questions.drinks.filter((code) => code === 'coffee' || code === 'tea' || code === 'water')
      : [],
  });
  if (!questions.mood && !questions.note && !drinks.length) return null;
  return (
    <View role="region" style={styles.box} accessibilityLabel={w.title}>
      {!booking && !page && (
        <Text role="heading" aria-level={3} style={styles.title}>
          {w.title}
        </Text>
      )}
      {questions.mood ? (
        <View role="group" style={styles.group} accessibilityLabel={w.moodQ}>
          {!booking && <Text style={styles.question}>{w.moodQ}</Text>}
          <FieldGroup error={invalid === 'mood' ? w.badChoice : undefined}>
            <View style={booking ? styles.group : styles.chips}>
              {MOODS.map((m) => (
                <WishChoice
                  disabled={disabled}
                  field="mood"
                  choice={m}
                  toggle={toggle}
                  key={m}
                  card={booking}
                  label={booking ? w.bookingMood[m] : `${MOOD_ICON[m]} ${w.mood[m]}`}
                  pressed={value.mood === m}
                />
              ))}
            </View>
          </FieldGroup>
        </View>
      ) : null}
      {drinks.length > 0 ? (
        <View role="group" style={styles.group} accessibilityLabel={w.drinkQ}>
          <Text style={styles.question}>{w.drinkQ}</Text>
          <FieldGroup
            error={invalid === 'drink' || invalid === 'drinkId' ? w.badChoice : undefined}
          >
            <View style={styles.chips}>
              {menu.map((item) => {
                const selected = value.drinkId === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={booking || item.photoUrl ? item.name : `☕ ${item.name}`}
                    disabled={disabled}
                    accessibilityState={{ selected, disabled }}
                    aria-pressed={selected}
                    style={[styles.choice, styles.tile, selected && styles.choiceOn]}
                    onPress={() =>
                      update({
                        drink: null,
                        drinkId: latest.current.value.drinkId === item.id ? null : item.id,
                      })
                    }
                  >
                    {item.photoUrl ? (
                      <Image
                        accessible={false}
                        source={{ uri: API_URL + item.photoUrl }}
                        style={styles.photo}
                      />
                    ) : booking ? null : (
                      <Text style={{ color: colors.plain }}>☕</Text>
                    )}
                    <Text style={[styles.choiceText, selected && styles.choiceTextOn]}>
                      {item.name}
                    </Text>
                  </Pressable>
                );
              })}
              {drinks.map((d) => (
                <WishChoice
                  disabled={disabled}
                  field="drink"
                  choice={d}
                  toggle={toggle}
                  key={d}
                  label={booking ? w.drink[d] : `${DRINK_ICON[d]} ${w.drink[d]}`}
                  pressed={value.drink === d}
                />
              ))}
            </View>
          </FieldGroup>
        </View>
      ) : null}
      {questions.note ? (
        <View style={styles.group}>
          <Text style={styles.question}>{w.noteQ}</Text>
          <FieldInput
            editable={!disabled}
            error={invalid === 'note' ? w.badNote : undefined}
            accessibilityLabel={w.noteQ}
            placeholder={w.notePlaceholder}
            placeholderTextColor={colors.muted}
            value={value.note ?? ''}
            onChangeText={(text) => update({ note: text || null })}
            maxLength={NOTE_MAX}
            multiline
            style={styles.input}
          />
          {page && !value.note ? null : (
            <Text style={styles.count}>
              {(value.note ?? '').length} / {NOTE_MAX}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

const WishChoice = memo(function WishChoice(props: {
  field: 'mood' | 'drink';
  choice: NonNullable<VisitWishes['mood' | 'drink']>;
  label: string;
  pressed: boolean;
  card?: boolean;
  disabled?: boolean;
  toggle: (field: 'mood' | 'drink', choice: NonNullable<VisitWishes['mood' | 'drink']>) => void;
}) {
  useTheme();
  const styles = useBranded(sheet);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      accessibilityState={{ selected: props.pressed, disabled: props.disabled }}
      aria-pressed={props.pressed}
      onPress={() => props.toggle(props.field, props.choice)}
      style={[styles.choice, props.card && styles.card, props.pressed && styles.choiceOn]}
    >
      <Text style={[styles.choiceText, props.pressed && styles.choiceTextOn]}>{props.label}</Text>
    </Pressable>
  );
});

const sheet = themedStyles(() => ({
  box: {
    gap: 12,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  group: { gap: 8 },
  question: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    maxWidth: '100%',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  card: { borderRadius: 16, minHeight: 52 },
  tile: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  photo: { width: 32, height: 32, borderRadius: 4 },
  choiceOn: { borderColor: colors.accentEdge, backgroundColor: colors.accent },
  choiceText: { minWidth: 0, flexShrink: 1, color: colors.ink, fontSize: 14, fontWeight: '600' },
  choiceTextOn: { color: colors.onAccent },
  input: {
    minHeight: 76,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 10,
    padding: 10,
    fontSize: 15,
    color: colors.ink,
  },
  count: { color: colors.muted, fontSize: 12, alignSelf: 'flex-end' },
}));
