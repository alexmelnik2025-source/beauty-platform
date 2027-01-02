import { View } from 'react-native';

/**
 * The space between the rows of a FlatList. Never put `gap` on the container of a list: when the
 * edge of the drawn part falls into such a gap, the list finds no row there and draws all of them.
 * These spaces belong to the rows, so every point of the list does too.
 */
export function listGap(gap: number) {
  const space = { height: gap };
  function RowGap() {
    return <View style={space} />;
  }
  return {
    row: RowGap,
    /** Under the header: only when a row or the empty text follows. */
    header: { paddingBottom: gap },
    footer: { paddingTop: gap },
  };
}
