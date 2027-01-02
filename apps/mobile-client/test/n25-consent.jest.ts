import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, ClientApi, type ClientInvibWorks } from '../src/api';
import { pl } from '../src/locales/pl';
import { consentWords } from '../src/screens/invib/consentWords';
import { InvibConsents } from '../src/screens/invib/InvibConsents';
import { invibConsentFromPush } from '../src/push';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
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
  Image: () => null,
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

const w = consentWords.pl;
const shown = (text: string) => [...mounted].some((p) => p.children === text);
const buttons = (label: string) =>
  [...mounted].filter((p) => p.onPress && p.accessibilityLabel?.startsWith(label));
async function press(label: string) {
  expect(buttons(label)).toHaveLength(1);
  await act(async () => buttons(label)[0]!.onPress!());
}
type Request = ClientInvibWorks['items'][number];
const request: Request = {
  id: 'work-1',
  state: 'asked',
  specialistName: 'Nazar',
  salonName: 'GESTALT',
  serviceName: 'Strzyżenie',
  visitDate: '2027-01-02',
  url: '/v1/public/photos/p1?exp=1&sig=s',
  beforeUrl: null,
  askedAt: '2027-01-02T08:00:00Z',
  answeredAt: null,
};
async function open(items: Request[], workId?: string) {
  const api = new ClientApi('', { get: async () => null, set: async () => undefined });
  const requests = jest.spyOn(api, 'invibRequests').mockResolvedValue({ items });
  const answer = jest.spyOn(api, 'answerInvib').mockResolvedValue(undefined);
  await act(async () =>
    root.render(
      createElement(InvibConsents, {
        api,
        t: pl,
        locale: 'pl',
        workId,
        onBack: jest.fn(),
        onSessionEnded: jest.fn(),
      }),
    ),
  );
  return { requests, answer };
}

it('the notification opens its own request, with everything the client agrees to', async () => {
  const { answer } = await open([request, { ...request, id: 'work-2' }], 'work-1');
  for (const text of ['Nazar prosi o zgodę', w.what, w.free]) expect(shown(text)).toBe(true);
  expect(answer).not.toHaveBeenCalled();
  await press(w.agree);
  expect(answer).toHaveBeenCalledWith('work-1', true);
  // The list, with the answer given.
  expect(shown(w.given)).toBe(true);
});

it('"Nie" is an answer, and a consent can be taken back from the profile', async () => {
  const first = await open([request], 'work-1');
  await press(w.no);
  expect(first.answer).toHaveBeenCalledWith('work-1', false);
  expect(shown(w.refused)).toBe(true);

  act(() => root.render(null));
  const { answer } = await open([{ ...request, state: 'given' }]);
  await press('Nazar');
  expect(buttons(w.agree)).toHaveLength(0);
  await press(w.takeBack);
  expect(answer).toHaveBeenCalledWith('work-1', false);
  expect(shown(w.withdrawn)).toBe(true);
});

it('keeps the question open when the answer did not arrive, and says when it is gone', async () => {
  const { answer, requests } = await open([request], 'work-1');
  answer.mockRejectedValueOnce(new ApiError(500, 'Server error'));
  await press(w.agree);
  expect(buttons(w.agree)).toHaveLength(1);
  answer.mockRejectedValueOnce(new ApiError(404, 'Not found'));
  requests.mockResolvedValue({ items: [] });
  await press(w.agree);
  expect(shown(w.gone)).toBe(true);
});

it('reads only its own notification', () => {
  expect(invibConsentFromPush({ type: 'invib_consent', invibWorkId: 'work-1' })).toBe('work-1');
  expect(invibConsentFromPush({ type: 'client_reminder', invibWorkId: 'work-1' })).toBeNull();
  expect(invibConsentFromPush({ type: 'invib_consent' })).toBeNull();
  expect(invibConsentFromPush(null)).toBeNull();
});

it('has every text in every language', () => {
  for (const words of Object.values(consentWords)) {
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
    expect(words.asks).toContain('{name}');
  }
});
