import { useState, type ReactNode } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { addDays, type Specialty, type SpokenLanguage } from '../../api';
import type { Dictionary } from '../../i18n';
import { dayChip, formatDay } from '../../format';
import { catalogFilters } from '../../locales/catalogFilters';
import {
  DAY_PARTS,
  hasPlace,
  hasTime,
  hoursText,
  lower,
  priceChoices,
  priceLimitText,
  radiusChoices,
  radiusText,
  whenText,
  withCurrent,
  type Conditions,
  type OfferSort,
  type Reading,
} from '../../offers';
import { languageChip } from '../../staffLanguageCodes';
import { themedStyles } from '../../theme';
import { Button, Chip, colors, Heading, Pressable } from '../../ui';

export type Section = 'when' | 'price' | 'distance' | 'sort' | 'all';
/** The strip of "Wybierz dzień": as far ahead as a search may look. */
const DAYS_AHEAD = 30;

/** "Kiedy? · Cena · Odległość" under the field: filled with what was chosen. */
export function ConditionChips(props: {
  conditions: Conditions;
  reading: Reading;
  onOpen: (section: Section) => void;
  /** On the map the chips lie over it and get no more room than one or two lines. */
  children?: ReactNode;
}) {
  const { conditions, reading } = props;
  const { words } = reading;
  const chips = [
    ['when', words.when, hasTime(conditions) && whenText(conditions, reading)],
    ['price', words.price, conditions.maxPrice && priceLimitText(conditions.maxPrice, reading)],
    [
      'distance',
      words.distance,
      conditions.bounds
        ? words.area
        : conditions.radiusKm !== undefined && radiusText(conditions.radiusKm, reading),
    ],
  ] as const;
  return (
    <View style={styles.chips}>
      {chips.map(([section, title, value]) => (
        <Chip
          key={section}
          label={`${value || title} ▾`}
          a11yLabel={value ? `${title.replace('?', '')}: ${value}` : title}
          pressed={Boolean(value)}
          onPress={() => props.onOpen(section)}
        />
      ))}
      {props.children}
    </View>
  );
}

/** One condition or all of them. Every choice works at once; the button shows how many fit. */
export function ConditionSheet(props: {
  section: Section;
  t: Dictionary;
  reading: Reading;
  currency: string;
  conditions: Conditions;
  languages: SpokenLanguage[];
  languageOptions: SpokenLanguage[];
  specialty: Specialty | null;
  specialtyOptions: Specialty[];
  /** A price order is fair only between prices of the service that was looked for. */
  canSortByPrice: boolean;
  locating: boolean;
  locationFailed: boolean;
  /** "(3)" on the button; nothing while the results are being read. */
  count: string | null;
  onConditions: (next: Conditions) => void;
  /** Needs the client's place, asked for only now. */
  onRadius: (km: number | undefined) => void;
  onSort: (sort: OfferSort) => void;
  onLanguages: (next: SpokenLanguage[]) => void;
  onSpecialty: (next: Specialty | null) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { section, t, reading, conditions, languages, specialty } = props;
  const { words, locale, timeZone, today } = reading;
  const tomorrow = addDays(today, 1);
  const { date } = conditions;
  const [picking, setPicking] = useState(Boolean(date && date !== today && date !== tomorrow));
  const all = section === 'all';
  const show = (part: Section) => all || section === part;
  const setDate = (next: string | undefined) => {
    const { date: _old, ...rest } = conditions;
    props.onConditions(next ? { ...rest, date: next } : rest);
  };
  const chooseDay = (next: string | undefined) => {
    setPicking(false);
    setDate(next);
  };
  const currency = conditions.maxPrice?.currency ?? props.currency;
  const title = {
    when: words.when,
    price: words.servicePrice,
    distance: words.distance,
    sort: words.sort,
    all: catalogFilters[locale].filters,
  }[section];
  const sorts: [OfferSort, string][] = [
    ['soonest', words.soonest],
    ...(props.canSortByPrice ? [['price', words.price] as [OfferSort, string]] : []),
    ['distance', words.distance],
    ['rating', words.rating],
  ];
  const heading = (text: string) => (all ? <Text style={styles.name}>{text}</Text> : null);
  return (
    <Modal visible transparent onRequestClose={props.onClose}>
      <View style={styles.overlay}>
        <Pressable
          accessible={false}
          focusable={false}
          aria-hidden
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={props.onClose}
        />
        <View style={styles.sheet} accessibilityViewIsModal role="dialog" aria-label={title}>
          <Heading>{title}</Heading>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.sections}>
            {section === 'when' ? (
              <>
                <Group label={words.when}>
                  <Chip
                    label={words.anyDay}
                    pressed={!date && !picking}
                    onPress={() => chooseDay(undefined)}
                  />
                  <Chip
                    label={words.today}
                    pressed={date === today && !picking}
                    onPress={() => chooseDay(today)}
                  />
                  <Chip
                    label={words.tomorrow}
                    pressed={date === tomorrow && !picking}
                    onPress={() => chooseDay(tomorrow)}
                  />
                  <Chip
                    label={words.pickDay}
                    pressed={picking}
                    expanded={picking}
                    onPress={() => setPicking(!picking)}
                  />
                </Group>
                {picking ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.days}
                  >
                    {Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i)).map((day) => {
                      const { weekday, day: number } = dayChip(day, locale);
                      const on = day === date;
                      return (
                        <Pressable
                          key={day}
                          accessibilityRole="button"
                          accessibilityLabel={formatDay(day, locale, timeZone)}
                          accessibilityState={{ selected: on }}
                          aria-pressed={on}
                          onPress={() => setDate(day)}
                          style={[styles.day, on && styles.dayOn]}
                        >
                          <Text style={[styles.weekday, on && styles.onDay]}>{weekday}</Text>
                          <Text style={[styles.number, on && styles.onDay]}>{number}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}
                <Text style={styles.name}>{words.hour}</Text>
                <Group label={words.hour}>
                  {DAY_PARTS.map((part, i) => {
                    const text = hoursText(part, reading) || words.allDay;
                    return (
                      <Chip
                        key={i}
                        label={text}
                        pressed={
                          part.fromMinute === conditions.fromMinute &&
                          part.toMinute === conditions.toMinute
                        }
                        onPress={() => {
                          const { fromMinute: _f, toMinute: _t, ...rest } = conditions;
                          props.onConditions({ ...rest, ...part });
                        }}
                      />
                    );
                  })}
                  {/* "od 15:30" came from a hint of the empty search. */}
                  {hasTime(conditions) &&
                  hoursText(conditions, reading) &&
                  !DAY_PARTS.some(
                    (part) =>
                      part.fromMinute === conditions.fromMinute &&
                      part.toMinute === conditions.toMinute,
                  ) ? (
                    <Chip
                      label={hoursText(conditions, reading)}
                      pressed
                      onPress={() => undefined}
                    />
                  ) : null}
                </Group>
              </>
            ) : null}
            {show('price') ? (
              <View style={styles.section}>
                {heading(words.servicePrice)}
                <Group label={words.servicePrice}>
                  {withCurrent(priceChoices(currency), conditions.maxPrice?.grosze).map(
                    (grosze) => (
                      <Chip
                        key={grosze}
                        label={priceLimitText({ grosze, currency }, reading)}
                        pressed={conditions.maxPrice?.grosze === grosze}
                        onPress={() =>
                          props.onConditions({ ...conditions, maxPrice: { grosze, currency } })
                        }
                      />
                    ),
                  )}
                  <Chip
                    label={words.any}
                    a11yLabel={`${words.price}: ${lower(words.any)}`}
                    pressed={!conditions.maxPrice}
                    onPress={() => {
                      const { maxPrice: _old, ...rest } = conditions;
                      props.onConditions(rest);
                    }}
                  />
                </Group>
              </View>
            ) : null}
            {show('distance') ? (
              <View style={styles.section}>
                {heading(words.distance)}
                <Group label={words.distance}>
                  {conditions.bounds ? (
                    <Chip label={words.area} pressed onPress={() => undefined} />
                  ) : null}
                  {withCurrent(radiusChoices(timeZone), conditions.radiusKm).map((km) => (
                    <Chip
                      key={km}
                      label={radiusText(km, reading)}
                      pressed={!conditions.bounds && conditions.radiusKm === km}
                      disabled={props.locating}
                      onPress={() => props.onRadius(km)}
                    />
                  ))}
                  <Chip
                    label={words.any}
                    a11yLabel={`${words.distance}: ${lower(words.any)}`}
                    pressed={!hasPlace(conditions)}
                    onPress={() => props.onRadius(undefined)}
                  />
                </Group>
              </View>
            ) : null}
            {all ? (
              <>
                <View style={styles.section}>
                  {heading(t.catalog.filterLanguage)}
                  <Group label={t.catalog.filterLanguage}>
                    <Chip
                      label={t.catalog.allLanguages}
                      pressed={!languages.length}
                      onPress={() => props.onLanguages([])}
                    />
                    {props.languageOptions.map((code) => (
                      <Chip
                        key={code}
                        label={languageChip(code, t)}
                        a11yLabel={t.spoken[code]}
                        pressed={languages.includes(code)}
                        onPress={() =>
                          props.onLanguages(
                            languages.includes(code)
                              ? languages.filter((other) => other !== code)
                              : [...languages, code],
                          )
                        }
                      />
                    ))}
                  </Group>
                </View>
                <View style={styles.section}>
                  {heading(t.catalog.filterKind)}
                  <Group label={t.catalog.filterKind}>
                    <Chip
                      label={t.catalog.allKinds}
                      pressed={!specialty}
                      onPress={() => props.onSpecialty(null)}
                    />
                    {props.specialtyOptions.map((kind) => (
                      <Chip
                        key={kind}
                        label={t.specialty[kind]}
                        pressed={specialty === kind}
                        onPress={() => props.onSpecialty(specialty === kind ? null : kind)}
                      />
                    ))}
                  </Group>
                </View>
              </>
            ) : null}
            {show('sort') ? (
              <View style={styles.section}>
                {heading(words.sort)}
                <Group label={words.sort}>
                  {sorts.map(([sort, label]) => (
                    <Chip
                      key={sort}
                      label={label}
                      pressed={conditions.sort === sort}
                      disabled={sort === 'distance' && props.locating}
                      onPress={() => props.onSort(sort)}
                    />
                  ))}
                </Group>
              </View>
            ) : null}
            {props.locating ? (
              <Text role="status" style={styles.small}>
                {t.catalog.locating}
              </Text>
            ) : props.locationFailed ? (
              <Text role="alert" style={styles.small}>
                {t.catalog.locationFailed}
              </Text>
            ) : null}
          </ScrollView>
          {all ? (
            <Button kind="link" label={t.catalog.clearLanguages} onPress={props.onClear} />
          ) : null}
          <Button
            label={
              catalogFilters[locale].showResults + (props.count === null ? '' : ` (${props.count})`)
            }
            onPress={props.onClose}
          />
        </View>
      </View>
    </Modal>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View role="group" aria-label={label} style={styles.chips}>
      {children}
    </View>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '88%',
    padding: 20,
    paddingBottom: 32,
    gap: 12,
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  sections: { gap: 16 },
  section: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  name: { fontSize: 17, fontWeight: '700', color: colors.ink },
  small: { color: colors.muted, fontSize: 14 },
  days: { flexDirection: 'row', gap: 8 },
  day: {
    minWidth: 52,
    minHeight: 56,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  dayOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  weekday: { color: colors.muted, fontSize: 13 },
  number: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  onDay: { color: colors.onAccent },
}));
