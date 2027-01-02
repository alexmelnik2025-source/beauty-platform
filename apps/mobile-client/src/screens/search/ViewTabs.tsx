import { Text, View } from 'react-native';
import type { Dictionary } from '../../i18n';
import { themedStyles, useBranded } from '../../theme';
import { colors, Pressable } from '../../ui';
import { useLargeText } from '../useLargeText';

/** The ways to look for somebody, in the order of the tabs. */
export const RESULT_VIEWS = ['list', 'invib', 'map'] as const;
export type ResultView = (typeof RESULT_VIEWS)[number];

/** N24: "Lista · InVib · Mapa" under the search field. */
export function ViewTabs(props: {
  t: Dictionary;
  view: ResultView;
  onView: (view: ResultView) => void;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { catalog } = props.t;
  const names = { list: catalog.viewList, invib: 'InVib', map: catalog.viewMap };
  return (
    <View
      role="group"
      aria-label={catalog.title}
      style={[styles.track, large && { flexWrap: 'wrap' }]}
    >
      {RESULT_VIEWS.map((view) => {
        const on = view === props.view;
        return (
          <Pressable
            key={view}
            accessibilityRole="button"
            accessibilityLabel={names[view]}
            aria-pressed={on}
            accessibilityState={{ selected: on }}
            onPress={() => props.onView(view)}
            style={[styles.tab, on && styles.on]}
          >
            <Text style={[styles.label, on && styles.onLabel]}>{names[view]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const sheet = themedStyles(() => ({
  track: { flexDirection: 'row', padding: 4, borderRadius: 14, backgroundColor: colors.soft },
  tab: {
    flexGrow: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  on: { backgroundColor: colors.segment, boxShadow: '0px 1px 3px rgba(0,0,0,0.14)' },
  label: { fontSize: 15, fontWeight: '500', color: colors.muted },
  onLabel: { fontWeight: '700', color: colors.onSegment },
}));
