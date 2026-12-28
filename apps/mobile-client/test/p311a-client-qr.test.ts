import { expect, it } from 'vitest';
import { encodeQr, utf8 } from '../src/qr';

it.each([{ payload: [] }, { payload: ['https://example.pl/pl/b/studio'] }, { payload: ['', ''] }])(
  'rejects arrays instead of encoding just the first character of each item: $payload',
  ({ payload }) => {
    for (const encode of [encodeQr, utf8]) {
      // @ts-expect-error Simulate malformed data crossing the string boundary at runtime.
      expect.soft(() => encode(payload)).toThrow(TypeError);
    }
  },
);
