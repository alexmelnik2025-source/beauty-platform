import { memo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { Dictionary } from '../../i18n';
import type { SearchWords } from '../../locales/searchWords';
import { subjectText, type SearchSubject, type Suggestions } from '../../offers';
import { salonAddress } from '../../format';
import { specialtyText } from '../../salon';
import { themedStyles, useTheme } from '../../theme';
import { colors, Pressable } from '../../ui';
import { wrapText } from '../profile/text';
import { Picture } from './parts';

/** Under the field while the client types: what they may mean, and what they looked for before. */
export const SearchPanel = memo(function SearchPanel(props: {
  t: Dictionary;
  words: SearchWords;
  suggestions: Suggestions | null;
  history: SearchSubject[];
  onSearch: (subject: SearchSubject) => void;
  onSalon: (salon: { slug: string; name: string }) => void;
  onClearHistory: () => void;
}) {
  useTheme();
  const { t, words, suggestions, history } = props;
  return (
    <View style={styles.panel}>
      {suggestions?.services.length ? (
        <Group title={words.services}>
          {suggestions.services.map(({ q, skills }) => {
            const text = subjectText(q, skills, words);
            return (
              <Row
                key={text}
                title={text}
                onPress={() => props.onSearch({ text, q, ...(skills.length && { skills }) })}
              />
            );
          })}
        </Group>
      ) : null}
      {suggestions?.specialists.length ? (
        <Group title={words.specialists}>
          {suggestions.specialists.map((person) => (
            <Row
              key={person.staffId}
              title={person.name}
              about={[specialtyText(person, t.specialty), person.salonName]
                .filter(Boolean)
                .join(' · ')}
              picture={<Picture url={person.photoUrl} name={person.name} size={42} round />}
              onPress={() => props.onSearch({ text: person.name, staffId: person.staffId })}
            />
          ))}
        </Group>
      ) : null}
      {suggestions?.salons.length ? (
        <Group title={words.salons}>
          {suggestions.salons.map((salon) => (
            <Row
              key={salon.slug}
              title={salon.name}
              about={salonAddress({ ...salon, postalCode: '', state: null })}
              picture={<Picture url={salon.photoUrl} name={salon.name} size={42} />}
              onPress={() => props.onSalon({ slug: salon.slug, name: salon.name })}
            />
          ))}
        </Group>
      ) : null}
      {history.length ? (
        <Group title={words.recent}>
          {history.map((subject) => (
            <Row key={subject.text} title={subject.text} onPress={() => props.onSearch(subject)} />
          ))}
          <Pressable accessibilityRole="button" onPress={props.onClearHistory} style={styles.clear}>
            <Text style={styles.clearText}>{words.clear}</Text>
          </Pressable>
        </Group>
      ) : null}
    </View>
  );
});

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View role="group" aria-label={title}>
      <Text role="heading" aria-level={2} style={styles.title}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Row(props: { title: string; about?: string; picture?: ReactNode; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.about].filter(Boolean).join(', ')}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
    >
      {props.picture}
      <View style={styles.text}>
        <Text style={styles.name}>{props.title}</Text>
        {props.about ? <Text style={styles.about}>{props.about}</Text> : null}
      </View>
      <Text aria-hidden style={styles.sign}>
        ›
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  panel: { gap: 16 },
  title: { color: colors.muted, fontSize: 14, fontWeight: '600', marginBottom: 2 },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  text: { flex: 1, minWidth: 0 },
  name: { ...wrapText, color: colors.ink, fontSize: 16, fontWeight: '600' },
  about: { ...wrapText, color: colors.muted, fontSize: 14 },
  sign: { color: colors.ink, fontSize: 18 },
  clear: { justifyContent: 'center', alignSelf: 'flex-start' },
  clearText: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '600' },
}));
