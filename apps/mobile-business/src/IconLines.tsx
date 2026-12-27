import { View } from 'react-native';

// Line segments in a 22-point viewport keep the outlines scalable on all three platforms.
export type IconPath = (readonly [number, number])[];

export function IconLines({ paths, color }: { paths: readonly IconPath[]; color: string }) {
  return paths.flatMap((points, path) =>
    points.slice(1).map(([x, y], i) => {
      const [a, b] = points[i]!;
      const length = Math.hypot(x - a, y - b);
      return (
        <View
          key={path + '-' + i}
          style={{
            position: 'absolute',
            height: 1.75,
            borderRadius: 1,
            backgroundColor: color,
            width: length + 1,
            left: (a + x - length - 1) / 2,
            top: (b + y - 1.75) / 2,
            transform: [{ rotate: Math.atan2(y - b, x - a) + 'rad' }],
          }}
        />
      );
    }),
  );
}
