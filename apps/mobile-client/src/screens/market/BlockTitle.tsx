import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { colors } from '../../ui';
import { themedStyles, useTheme } from '../../theme';

export function BlockTitle({
  title,
  note,
  more,
}: {
  title: string;
  note?: string;
  more?: ReactNode;
}) {
  useTheme();
  return (
    <View style={styles.head}>
      <Text role="heading" aria-level={2} style={styles.title}>
        {title}
      </Text>
      {!!note && <Text style={styles.muted}>{note}</Text>}
      {more}
    </View>
  );
}

const styles = themedStyles(() => ({
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  title: { fontSize: 20, fontWeight: '800', color: colors.ink, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
}));
