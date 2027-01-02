type Sized = { width: number; height: number };
export type Placed<T> = { item: T; index: number; left: number; top: number; height: number };

/** Very tall and very wide photos are cut, so that one never fills the screen or is a thin line. */
const TALLEST = 1.6;
const WIDEST = 0.6;

/** Two columns: each next photo goes under the shorter one. */
export function masonry<T extends Sized>(items: readonly T[], width: number, gap: number) {
  const column = Math.max(0, (width - gap) / 2);
  const bottoms: [number, number] = [0, 0];
  const placed = items.map((item, index): Placed<T> => {
    const side = bottoms[1] < bottoms[0] ? 1 : 0;
    const shape = item.width > 0 && item.height > 0 ? item.height / item.width : 1;
    const height = Math.round(column * Math.min(TALLEST, Math.max(WIDEST, shape)));
    const top = bottoms[side];
    bottoms[side] += height + gap;
    return { item, index, left: side * (column + gap), top, height };
  });
  return { placed, column, height: Math.max(0, Math.max(...bottoms) - gap) };
}

/** Only the photos on and near the screen are drawn: the feed has no end. */
export function near<T>(placed: readonly Placed<T>[], from: number, screen: number) {
  return placed.filter(
    ({ top, height }) => top < from + 2 * screen && top + height > from - screen,
  );
}
