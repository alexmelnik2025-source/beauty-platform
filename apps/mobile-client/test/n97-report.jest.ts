import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ReportButton } from '../src/ReportButton';
import { reportWords } from '../src/screens/reportWords';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Control>();
function MockView(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockView,
  ScrollView: MockView,
  Modal: MockView,
  KeyboardAvoidingView: MockView,
  Pressable: MockView,
  Text: MockView,
  TextInput: MockView,
  ActivityIndicator: () => null,
}));
jest.mock('expo-secure-store', () => ({}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const w = reportWords.pl;
const shown = (text: string) => [...mounted].some((p) => p.children === text);
async function press(label: string) {
  const found = [...mounted].filter(
    (p) =>
      p.onPress &&
      (p.accessibilityLabel === label ||
        (p.children as { props?: { children?: unknown } })?.props?.children === label),
  );
  expect(found).toHaveLength(1);
  await act(async () => found[0]!.onPress!());
}
async function open(signedIn: boolean) {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(signedIn);
  const report = jest.spyOn(api, 'report').mockResolvedValue(undefined);
  await act(async () =>
    root.render(
      createElement(ReportButton, { api, t: pl, locale: 'pl', about: { photoId: 'photo' } }),
    ),
  );
  return report;
}

it('needs an account', async () => {
  await open(false);
  expect(shown(w.report)).toBe(false);
});

it('sends the reason and the words, and says what went wrong', async () => {
  const report = await open(true);
  report.mockRejectedValueOnce(new ApiError(429, 'x', 'RATE_LIMITED'));
  await press(w.report);
  expect([...mounted].find((p) => p.accessibilityLabel === w.send)?.disabled).toBe(true);
  await press(w.reasons.not_own);
  act(() => [...mounted].find((p) => p.onChangeText)!.onChangeText!(' Moja praca '));
  await press(w.send);
  expect(shown(pl.error.tooMany)).toBe(true);
  await press(w.send);
  expect(report).toHaveBeenLastCalledWith({
    photoId: 'photo',
    reason: 'not_own',
    text: 'Moja praca',
  });
  expect(shown(w.sent)).toBe(true);
});
