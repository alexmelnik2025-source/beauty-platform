import { afterEach, expect, it, vi } from 'vitest';
import { en } from '../src/locales/en';
import { saveMyData } from '../src/myData';

const { Platform, AppState, share } = vi.hoisted(() => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active' },
  share: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform, AppState, Share: { share } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  share.mockReset();
  AppState.currentState = 'active';
});

it.each(['ios', 'android', 'web'])('drops an export cancelled while waiting on %s', async (os) => {
  Platform.OS = os;
  const createElement = vi.fn();
  vi.stubGlobal('document', { createElement });
  const request = new AbortController();
  const late = Promise.resolve('{}').then((json) =>
    saveMyData(json, 'old.json', 'Export', request.signal),
  );
  request.abort();
  await late;
  expect(createElement).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
});

it('only opens the share sheet for a fresh export after returning to the app', async () => {
  Platform.OS = 'ios';
  AppState.currentState = 'background';
  await saveMyData('{}', 'old.json', 'Export');
  AppState.currentState = 'active';
  await saveMyData('{}', 'new.json', 'Export', new AbortController().signal);
  expect(share).toHaveBeenCalledExactlyOnceWith(
    { title: 'Export', message: '{}' },
    { subject: 'new.json', dialogTitle: 'Export' },
  );
});

it('skips downloads in a hidden browser tab and allows a new download on return', async () => {
  Platform.OS = 'web';
  vi.useFakeTimers();
  const link = { click: vi.fn(), remove: vi.fn() };
  const doc = { hidden: true, createElement: vi.fn(() => link), body: { append: vi.fn() } };
  vi.stubGlobal('document', doc);
  await saveMyData('{}', 'old.json', 'Export');
  expect(doc.createElement).not.toHaveBeenCalled();
  doc.hidden = false;
  await saveMyData('{}', 'new.json', 'Export');
  expect(link.click).toHaveBeenCalledOnce();
  vi.runAllTimers();
});

it.each(['wallet', 'another tab'])('skips the mounted web export behind %s', async (screen) => {
  Platform.OS = 'web';
  const createElement = vi.fn();
  const button = {
    getAttribute: () => en.visits.downloadData,
    closest: (selector: string) =>
      selector === '[role="tabpanel"]'
        ? { getAttribute: () => en.visits.profile }
        : screen === 'another tab'
          ? {}
          : null,
    getClientRects: () => (screen === 'wallet' ? [] : [{}]),
  };
  vi.stubGlobal('document', { querySelectorAll: () => [button], createElement });
  await saveMyData('{}', 'old.json', 'Export');
  expect(createElement).not.toHaveBeenCalled();
});

it('allows a visible retry even when another tab has a hidden retry button', async () => {
  Platform.OS = 'web';
  vi.useFakeTimers();
  const link = { click: vi.fn(), remove: vi.fn() };
  const button = (panel: string, hidden: boolean) => ({
    getAttribute: () => en.retry,
    closest: (selector: string) =>
      selector === '[role="tabpanel"]' ? { getAttribute: () => panel } : hidden ? {} : null,
    getClientRects: () => [{}],
  });
  vi.stubGlobal('document', {
    querySelectorAll: () => [button(en.appTitle, true), button(en.visits.profile, false)],
    createElement: () => link,
    body: { append: vi.fn() },
  });
  await saveMyData('{}', 'retry.json', 'Export');
  expect(link.click).toHaveBeenCalledOnce();
  vi.runAllTimers();
});
