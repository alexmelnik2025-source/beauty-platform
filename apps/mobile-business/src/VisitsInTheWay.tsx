import { useRef } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { fill, type Dictionary } from './i18n';
import { Button, colors } from './ui';
import { themedStyles } from './theme';

/**
 * "There are visits here" before time is blocked over them (owner 26.12.2026). They stay as they
 * are. `count` is unknown to people who may not see these visits.
 */
export function VisitsInTheWay(props: {
  t: Dictionary;
  count?: number;
  onBlock: () => void;
  onBack: () => void;
}) {
  const b = props.t.blocks;
  const decided = useRef(false);
  function decide(action: () => void) {
    if (decided.current) return;
    decided.current = true;
    action();
  }
  const back = () => decide(props.onBack);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={back}>
      <View style={styles.overlay}>
        <View style={styles.sheet} role="alertdialog" aria-label={b.visitsTitle}>
          <ScrollView contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={styles.title}>
              {b.visitsTitle}
            </Text>
            <Text style={styles.text}>
              {props.count && Number.isSafeInteger(props.count) && props.count > 0
                ? fill(b.visitsText, { count: String(props.count) })
                : b.visitsTextUnknown}
            </Text>
            <Button label={b.blockAnyway} onPress={() => decide(props.onBlock)} />
            <Button kind="secondary" label={b.goBack} onPress={back} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '85%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  content: { padding: 20, gap: 12 },
  title: { fontSize: 20, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, lineHeight: 22, color: colors.ink },
}));
