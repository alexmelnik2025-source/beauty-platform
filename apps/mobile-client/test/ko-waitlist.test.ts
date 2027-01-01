import { createElement, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistLeaveAction } from '../src/screens/VisitsScreen';
import { Button } from '../src/ui';
import { expect, it, vi } from 'vitest';
import { waitlistChoice } from '../src/waitlist';

it.each(['', '   ', '600x111222', '+0 600 111 222'])(
  'requires a valid phone only for automatic booking (%j)',
  (phone) => {
    expect(waitlistChoice(false, ' Anna ', true, phone, 'Europe/Warsaw')).toEqual({
      kind: 'phone',
    });
    expect(waitlistChoice(false, ' Anna ', false, phone, 'Europe/Warsaw')).toEqual({
      kind: 'join',
      name: 'Anna',
      phone: null,
    });
  },
);

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(Object.values(DICTIONARIES))(
  'only the explicit confirmation leaves the list ($waitlist.leave)',
  (t) => {
    const props = {
      t,
      label: t.waitlist.leave,
      busy: false,
      onAsk: vi.fn(),
      onDismiss: vi.fn(),
      onConfirm: vi.fn(),
    };
    function buttons(asking: boolean) {
      vi.mocked(Button).mockClear();
      renderToStaticMarkup(createElement(WaitlistLeaveAction, { ...props, asking }));
      return vi.mocked(Button).mock.calls.map(([button]) => button);
    }
    const initial = buttons(false);
    expect(initial.map((b) => b.label)).toEqual([t.waitlist.leave]);
    initial[0]!.onPress();
    expect(props.onAsk).toHaveBeenCalledOnce();
    const choices = buttons(true);
    expect(choices.map((b) => b.label)).toEqual([t.visit.cancelNo, t.waitlist.leaveYes]);
    choices[0]!.onPress();
    expect(props.onDismiss).toHaveBeenCalledOnce();
    expect(props.onConfirm).not.toHaveBeenCalled();
    buttons(true)[1]!.onPress();
    expect(props.onConfirm).toHaveBeenCalledOnce();
  },
);
