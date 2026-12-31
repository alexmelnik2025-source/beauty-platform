import { createElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { SalonsScreen, salonSelectionKey, type SalonChoice } from '../src/screens/SalonsScreen';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const presses: (() => void)[] = [];
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    Platform: { ...web.Platform, OS: 'android' },
    Pressable: (props: import('react-native').PressableProps) => {
      if (props.onPress) presses.push(props.onPress as () => void);
      return createElement(web.Pressable, props);
    },
  };
});

beforeEach(() => {
  presses.length = 0;
});

const salon: SalonChoice = {
  orgId: 'company',
  locationId: 'branch-7',
  currency: 'PLN',
  role: 'owner',
  locationName: 'Studio',
  orgName: 'Studio',
  city: 'Łódź',
};

function render(choices: SalonChoice[], t = DICTIONARIES.en) {
  const onChoose = vi.fn();
  const onCreate = vi.fn();
  const onSignOut = vi.fn(async () => {});
  const html = renderToStaticMarkup(
    createElement(SalonsScreen, { t, choices, onChoose, onCreate, onSignOut }),
  );
  return { html, onChoose, onCreate, onSignOut };
}

it('offers creation only once on repeated taps with no salons', () => {
  const { html, onCreate, onChoose } = render([]);
  expect(html).toContain(DICTIONARIES.en.salons.none);
  presses[0]!();
  presses[0]!();
  expect(onCreate).toHaveBeenCalledTimes(1);
  expect(onChoose).not.toHaveBeenCalled();
});

it.each(LOCALES)(
  'keeps the full native label and selects the original single choice once (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    const name = 'Żółć'.repeat(40);
    const choice = { ...salon, locationName: ' ' + name + ' ' };
    const { html, onChoose, onSignOut } = render([choice], t);
    expect(html).toContain(`aria-label="${name} · Studio · Łódź · ${t.salons.role.owner}"`);
    expect(html).not.toContain(t.salons.create);
    presses[0]!();
    presses[0]!();
    presses[1]!();
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose.mock.calls[0]![0]).toBe(choice);
    expect(salonSelectionKey(choice)).toBe('1');
    expect(onSignOut).not.toHaveBeenCalled();
  },
);

it('does not announce an empty separator when the role and city are missing', () => {
  const { html } = render([{ ...salon, role: undefined, city: ' ' } as unknown as SalonChoice]);
  expect(html).toContain('aria-label="Studio"');
});

it('still identifies a branch when all display fields are missing', () => {
  const { html } = render([{ orgId: salon.orgId, locationId: salon.locationId } as SalonChoice]);
  expect(html).toContain('aria-label="branch-7"');
  expect(html).toContain('>branch-7<');
});
