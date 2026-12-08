import { StyleSheet, Text, View } from 'react-native';
import type { Dictionary } from './i18n';
import { Pressable } from './ui';

const tabs = ['home', 'search', 'visits', 'market', 'profile'] as const;
export type ClientTab = (typeof tabs)[number];

export function TabBar({
  t,
  selected,
  onSelect,
}: {
  t: Dictionary;
  selected: ClientTab;
  onSelect: (tab: ClientTab) => void;
}) {
  const labels = { ...t.navigation, visits: t.appTitle, profile: t.visits.profile };
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {tabs.map((tab) => {
        const active = tab === selected;
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={labels[tab]}
            accessibilityState={{ selected: active }}
            aria-selected={active}
            onPress={() => onSelect(tab)}
            style={[styles.tab, active && styles.active]}
          >
            <TabIcon tab={tab} color={active ? '#fff' : '#111'} />
            <Text style={[styles.label, active && styles.light]}>{labels[tab]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TabIcon({ tab, color }: { tab: ClientTab; color: string }) {
  const stroke = { borderColor: color };
  return (
    <View accessible={false} aria-hidden style={styles.icon}>
      {tab === 'home' ? (
        <>
          <View style={[styles.roof, stroke]} />
          <View style={[styles.house, stroke]} />
        </>
      ) : tab === 'search' ? (
        <>
          <View style={[styles.lens, stroke]} />
          <View style={[styles.handle, { backgroundColor: color }]} />
        </>
      ) : tab === 'visits' ? (
        <View style={[styles.calendar, stroke]}>
          <View style={[styles.rule, { backgroundColor: color }]} />
        </View>
      ) : tab === 'market' ? (
        <>
          <View style={[styles.bagHandle, stroke]} />
          <View style={[styles.bag, stroke]} />
        </>
      ) : (
        <>
          <View style={[styles.head, stroke]} />
          <View style={[styles.shoulders, stroke]} />
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    marginHorizontal: 8,
    marginTop: 4,
    marginBottom: 8,
    padding: 4,
    backgroundColor: '#fff',
    borderRadius: 32,
    boxShadow: '0px 3px 12px rgba(0,0,0,0.16)',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    gap: 3,
    borderRadius: 28,
  },
  active: { backgroundColor: '#000' },
  label: { fontSize: 12, fontWeight: '600', textAlign: 'center', color: '#111' },
  light: { color: '#fff' },
  icon: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  roof: {
    position: 'absolute',
    top: 3,
    width: 13,
    height: 13,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    transform: [{ rotate: '45deg' }],
  },
  house: { marginTop: 6, width: 15, height: 12, borderWidth: 2, borderTopWidth: 0 },
  lens: {
    position: 'absolute',
    left: 1,
    top: 1,
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 2,
  },
  handle: {
    position: 'absolute',
    width: 9,
    height: 2,
    left: 13,
    top: 16,
    transform: [{ rotate: '45deg' }],
  },
  calendar: { width: 19, height: 17, borderWidth: 2, borderRadius: 3 },
  rule: { height: 2, marginTop: 3 },
  bagHandle: {
    position: 'absolute',
    top: 1,
    width: 10,
    height: 7,
    borderWidth: 2,
    borderRadius: 4,
  },
  bag: { marginTop: 5, width: 18, height: 15, borderWidth: 2, borderRadius: 3 },
  head: { width: 9, height: 9, borderRadius: 5, borderWidth: 2 },
  shoulders: {
    marginTop: 2,
    width: 18,
    height: 9,
    borderWidth: 2,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
  },
});
