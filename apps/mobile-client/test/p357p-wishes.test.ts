import { ErrorText } from '../src/ui';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientAppointment, type Hold } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { visitCardWords } from '../src/screens/visitCardWords';
import { VisitScreen } from '../src/screens/VisitScreen';
import { WishPhotosPicker } from '../src/WishPhotosPicker';
import { NOTE_MAX, NO_WISHES } from '../src/wishes';

vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Keyboard: { dismiss: vi.fn() },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Image: () => null,
}));

type Control = {
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  value?: string;
  onPress: () => void;
  onChangeText: (text: string) => void;
};
const controls = new Map<string, Control>();
vi.mock('../src/ui', () => {
  function control(props: Control) {
    useLayoutEffect(() => {
      const key = props.a11yLabel ?? props.accessibilityLabel ?? props.label;
      if (!key) return;
      controls.set(key, props);
      return () => {
        controls.delete(key);
      };
    }, [props]);
    return null;
  }
  return {
    colors: {},
    Card: ({ children }: { children: ReactNode }) => children,
    Heading: () => null,
    Button: control,
    Pressable: control,
    FieldInput: control,
    ErrorText: vi.fn(() => null),
  };
});
vi.mock('../src/ReviewCard', () => ({ ReviewCard: vi.fn(() => null) }));
vi.mock('../src/screens/VisitPayment', () => ({ VisitPayment: () => null }));
vi.mock('../src/screens/VisitProductsCard', () => ({ VisitProductsCard: () => null }));
vi.mock('../src/screens/ShippingCheckout', () => ({ ShippingCheckout: () => null }));
vi.mock('../src/screens/MoveProductsCard', () => ({ MoveProductsCard: () => null }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.mocked(launchImageLibraryAsync).mockReset();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const words = visitCardWords.en;
const booked = {
  id: 'booked',
  status: 'confirmed',
  date: '2099-01-02',
  time: '11:00',
  start: '2099-01-02T10:00:00Z',
  end: '2099-01-02T11:00:00Z',
  timezone: 'Europe/Warsaw',
  changeableUntil: '2099-01-01T10:00:00Z',
  canChange: true,
  salon: {
    name: 'Studio',
    slug: 'studio',
    addressLine: 'Polna 1',
    city: 'Warsaw',
    postalCode: '00-001',
    phone: '+48123',
  },
  staff: { id: 'specialist', displayName: 'Anna' },
  service: { id: 'cut', name: 'Haircut', durationMinutes: 60, priceGrosze: 8000 },
  currency: 'PLN',
  coupons: [],
} as unknown as ClientAppointment;
const w = t.wishStep;
function client() {
  return new ClientApi('', { get: vi.fn(), set: vi.fn() });
}
async function press(label: string, twice = false) {
  const button = controls.get(label)!;
  expect(button.disabled || button.busy).toBeFalsy();
  await act(async () => {
    button.onPress();
    if (twice) button.onPress();
  });
}
async function openWishes(note: string | null) {
  const api = client();
  const visit = {
    ...booked,
    canChangeWishes: true,
    wishes: { ...NO_WISHES, note },
    wishQuestions: { mood: false, drinks: [], note: true },
  };
  vi.spyOn(api, 'appointment').mockResolvedValue(visit);
  vi.spyOn(api, 'visitPhotos').mockResolvedValue({ items: [], deleteAfter: null });
  const saved = Promise.withResolvers<ClientAppointment>();
  const update = vi.spyOn(api, 'updateWishes').mockReturnValue(saved.promise);
  await act(async () =>
    root.render(
      h(VisitScreen, {
        api,
        t,
        locale: 'en',
        visit,
        onChanged: vi.fn(),
        onBook: vi.fn(),
        onBack: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  await press(`${words.wishes}: ${note || words.add}`);
  return { visit, update, saved };
}
function edit(note: string) {
  act(() => controls.get(w.noteQ)!.onChangeText(note));
}

it('returns to empty wishes after clearing the last answer and saving from the exit dialog', async () => {
  const { visit, update, saved } = await openWishes('Short fringe');
  edit('   ');
  await press(t.visit.back);
  expect(controls.has(words.discard)).toBe(true);
  await press(words.save, true);
  expect(update).toHaveBeenCalledExactlyOnceWith(visit.id, NO_WISHES);
  expect(controls.has(words.discard)).toBe(false);
  await act(async () => saved.resolve({ ...visit, wishes: NO_WISHES }));
  await press(`${words.wishes}: ${words.add}`);
  expect(controls.get(w.noteQ)?.value).toBe('');
  expect(controls.get(words.save)?.disabled).toBe(true);
});

it('sends one bounded note on double save and reopens the server version', async () => {
  const { visit, update, saved } = await openWishes(null);
  edit('  \n ');
  expect(controls.get(words.save)?.disabled).toBe(true);
  const prefix = 'a'.repeat(NOTE_MAX - 2);
  // Simulate a paste from a platform that did not enforce maxLength.
  edit(prefix + ' 🙂' + 'x'.repeat(5000));
  await press(words.save, true);
  const wishes = { ...NO_WISHES, note: prefix };
  expect(update).toHaveBeenCalledExactlyOnceWith(visit.id, wishes);
  expect(controls.get(words.save)?.busy).toBe(true);
  await act(async () => saved.resolve({ ...visit, wishes }));
  await press(`${words.wishes}: ${prefix}`);
  expect(controls.get(w.noteQ)?.value).toBe(prefix);
  expect(controls.get(words.save)?.disabled).toBe(true);
});

it('replaces a rejected photo after gallery denial without resending the rejected file', async () => {
  const api = client();
  const hold = { holdId: 'hold', holdToken: 'test' } as Hold;
  const photo = (id: string) => ({
    id,
    url: '/photos/' + id,
    contentType: 'image/png',
    sizeBytes: 12,
    createdAt: '2026-01-01T10:00:00Z',
  });
  vi.spyOn(api, 'holdPhotos').mockResolvedValue({ items: [photo('existing')], deleteAfter: null });
  const upload = vi
    .spyOn(ClientApi.prototype, 'addHoldPhoto')
    .mockRejectedValueOnce(new ApiError(415, 'Unsupported photo'))
    .mockResolvedValueOnce(photo('replacement'));
  const asset = (uri: string) => ({
    uri,
    width: 100,
    height: 100,
    file: new File([uri], uri, { type: 'image/png' }),
  });
  const first = asset('first.png');
  const replacement = asset('replacement.png');
  const pick = vi
    .mocked(launchImageLibraryAsync)
    .mockRejectedValueOnce(new Error('Permission denied'))
    .mockResolvedValueOnce({ canceled: false, assets: [first] })
    .mockResolvedValueOnce({ canceled: false, assets: [replacement] });
  await act(async () => root.render(h(WishPhotosPicker, { api, t, hold })));
  const errors = vi.mocked(ErrorText);
  await press(w.photosAdd);
  expect(errors.mock.calls.at(-1)?.[0].children).toContain(w.photosNoAccess);
  expect(upload).not.toHaveBeenCalled();
  await press(w.photosAdd);
  expect(errors.mock.calls.at(-1)?.[0].children).toContain(w.photosBadType);
  expect(controls.has(t.retry)).toBe(false);
  expect(upload).toHaveBeenCalledExactlyOnceWith(hold, first.file, 'image/png');
  await press(w.photosAdd);
  expect(upload).toHaveBeenCalledTimes(2);
  expect(upload.mock.calls[1]?.[1]).toBe(replacement.file);
  expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 2 }));
  for (const n of ['1', '2']) {
    expect(controls.has(`${w.photosRemove}: ${fill(w.photoAlt, { n })}`)).toBe(true);
  }
});
