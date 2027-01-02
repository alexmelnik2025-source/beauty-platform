import { memo } from 'react';
import { View } from 'react-native';
import { IconLines, type IconPath } from '../IconLines';
import type { Notice } from '../notifications';
import { colors } from '../ui';
import { themedStyles } from '../theme';

type Outline = {
  lines: IconPath[];
  /** Rounded shapes: left, top, width, height, radius. */
  rounds?: (readonly [number, number, number, number, number])[];
};

const calendar: Outline = {
  rounds: [[3, 4, 16, 15, 3]],
  lines: [
    [
      [4, 9],
      [18, 9],
    ],
    [
      [7.5, 2.5],
      [7.5, 6],
    ],
    [
      [14.5, 2.5],
      [14.5, 6],
    ],
  ],
};
const bag: Outline = {
  lines: [
    [
      [4, 7],
      [18, 7],
      [17, 19],
      [5, 19],
      [4, 7],
    ],
    [
      [8, 7],
      [8, 3],
      [14, 3],
      [14, 7],
    ],
  ],
};
const message: Outline = {
  lines: [
    [
      [3, 4],
      [19, 4],
      [19, 15],
      [11, 15],
      [6, 19],
      [6, 15],
      [3, 15],
      [3, 4],
    ],
    [
      [7, 8],
      [15, 8],
    ],
    [
      [7, 11],
      [12, 11],
    ],
  ],
};
const chart: Outline = {
  lines: [
    [
      [3, 19],
      [19, 19],
    ],
    [
      [6, 15.5],
      [6, 11],
    ],
    [
      [11, 15.5],
      [11, 4],
    ],
    [
      [16, 15.5],
      [16, 8],
    ],
  ],
};
const cross = (x: number, y: number): IconPath[] => [
  [
    [x - 2, y - 2],
    [x + 2, y + 2],
  ],
  [
    [x + 2, y - 2],
    [x - 2, y + 2],
  ],
];
const plus = (outline: Outline, lines: IconPath[]): Outline => ({
  ...outline,
  lines: [...outline.lines, ...lines],
});

/** One outline per kind; `visits.unclosed` is the black card above the news, not a row. */
export const noticeIcons: Record<Exclude<Notice['type'], 'visits.unclosed'>, Outline> = {
  'appointment.booked': calendar,
  'appointment.created': calendar,
  'appointment.rescheduled': {
    rounds: [[3, 3, 16, 16, 8]],
    lines: [
      [
        [11, 6.5],
        [11, 11],
        [14, 13],
      ],
    ],
  },
  'appointment.cancelled': plus(calendar, cross(11, 14)),
  'appointment.product_added': plus(bag, [
    [
      [11, 10],
      [11, 16],
    ],
    [
      [8, 13],
      [14, 13],
    ],
  ]),
  // An hourglass: a client waits for the answer.
  'appointment.awaiting_approval': {
    lines: [
      [
        [5, 3],
        [17, 3],
        [5, 19],
        [17, 19],
        [5, 3],
      ],
    ],
  },
  // The sun.
  'summary.morning': {
    rounds: [[7, 7, 8, 8, 4]],
    lines: [
      [
        [11, 2],
        [11, 4],
      ],
      [
        [11, 18],
        [11, 20],
      ],
      [
        [2, 11],
        [4, 11],
      ],
      [
        [18, 11],
        [20, 11],
      ],
      [
        [4.6, 4.6],
        [6, 6],
      ],
      [
        [16, 16],
        [17.4, 17.4],
      ],
      [
        [17.4, 4.6],
        [16, 6],
      ],
      [
        [6, 16],
        [4.6, 17.4],
      ],
    ],
  },
  // A bank card.
  'settlement.reminder': {
    rounds: [[2, 4, 18, 14, 3]],
    lines: [
      [
        [3, 9],
        [19, 9],
      ],
      [
        [6, 14],
        [10, 14],
      ],
    ],
  },
  'shop.sync_failed': {
    lines: [
      [
        [11, 3],
        [20, 18],
        [2, 18],
        [11, 3],
      ],
      [
        [11, 9],
        [11, 12.5],
      ],
      [
        [11, 15],
        [11, 15.5],
      ],
    ],
  },
  // A box.
  'shop.low_stock': {
    lines: [
      [
        [3, 7],
        [11, 3],
        [19, 7],
        [19, 15],
        [11, 19],
        [3, 15],
        [3, 7],
        [11, 11],
        [19, 7],
      ],
      [
        [11, 11],
        [11, 19],
      ],
    ],
  },
  'review.new': message,
  'review.private': message,
  'shop.order_new': bag,
  'shop.order_cancelled': plus(bag, cross(11, 13)),
  // A gift card with a ribbon.
  'voucher.order_new': {
    rounds: [[2, 4, 18, 14, 3]],
    lines: [
      [
        [8, 5],
        [8, 17],
      ],
      [
        [3, 11],
        [19, 11],
      ],
    ],
  },
  'summary.daily': chart,
  'summary.monthly': chart,
  'statement.monthly': chart,
};
/** A kind newer than this app: a circle with an “i”. */
const unknown: Outline = {
  rounds: [[3, 3, 16, 16, 8]],
  lines: [
    [
      [11, 10],
      [11, 15],
    ],
    [
      [11, 6.5],
      [11, 7],
    ],
  ],
};

export const NoticeIcon = memo(function NoticeIcon({ type }: { type: Notice['type'] }) {
  const { lines, rounds = [] } =
    typeof type === 'string' && Object.hasOwn(noticeIcons, type)
      ? noticeIcons[type as keyof typeof noticeIcons]
      : unknown;
  return (
    <View aria-hidden style={styles.tile}>
      <View style={styles.icon}>
        {rounds.map(([left, top, width, height, borderRadius], i) => (
          <View
            key={i}
            style={{
              position: 'absolute',
              left,
              top,
              width,
              height,
              borderRadius,
              borderWidth: 1.75,
              borderColor: colors.ink,
            }}
          />
        ))}
        <IconLines paths={lines} color={colors.ink} />
      </View>
    </View>
  );
});

const styles = themedStyles(() => ({
  tile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  icon: { width: 22, height: 22 },
}));
