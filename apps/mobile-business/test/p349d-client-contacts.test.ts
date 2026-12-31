import React, { createElement, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyContacts } from '../src/clientContacts';
import type { FormField } from '../src/formFields';
import { pl as t } from '../src/locales/pl';
import { ClientContactsFields, useClientLayout } from '../src/screens/ClientContactsFields';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const fields = new Map<string, ComponentProps<typeof FormField>>();
vi.mock('../src/formFields', () => ({
  FormField: (props: ComponentProps<typeof FormField>) => {
    fields.set(props.accessibilityLabel!, props);
    return null;
  },
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const labels = t.clientCard;
const contacts = {
  name: 'Anna',
  phone: '+48600100200',
  email: 'anna@example.org',
  locale: 'uk' as const,
};
function render(props: Partial<ComponentProps<typeof ClientContactsFields>>) {
  fields.clear();
  const onChange = vi.fn();
  renderToStaticMarkup(
    createElement(ClientContactsFields, {
      t,
      form: contacts,
      problem: null,
      timeZone: 'Europe/Warsaw',
      onChange,
      ...props,
    }),
  );
  return onChange;
}

it.each(['name', 'phone', 'email'] as const)(
  'round-trips an empty %s without filling in other contacts',
  (key) => {
    const empty = emptyContacts('uk');
    const fill = render({ form: empty });
    for (const field of ['name', 'phone', 'email'] as const) {
      expect(fields.get(labels[field])?.value).toBe('');
    }
    fields.get(labels[key])!.onChangeText!(contacts[key]);
    expect(fill).toHaveBeenCalledWith({ ...empty, [key]: contacts[key] });

    const clear = render({ form: contacts });
    fields.get(labels[key])!.onChangeText!('');
    expect(clear).toHaveBeenCalledWith({ ...contacts, [key]: '' });
  },
);

it.each(['phone', 'email'] as const)(
  'prioritizes the duplicate warning only while %s is marked as taken',
  (field) => {
    const duplicate = field === 'phone' ? labels.phoneExists : labels.emailExists;
    const invalid = field === 'phone' ? labels.badPhone : labels.badEmail;
    render({ problem: field, duplicate: { field } });
    expect(fields.get(labels[field])?.error).toBe(duplicate);
    expect([...fields.values()].filter((input) => input.error)).toHaveLength(1);
    render({ problem: field });
    expect(fields.get(labels[field])?.error).toBe(invalid);
    render({ form: { ...contacts, [field]: '' } });
    expect(fields.get(labels[field])).toMatchObject({ value: '', error: undefined });
  },
);

it('stacks client details at 320 px and 200% before the first text measurement', () => {
  function Layout() {
    return useClientLayout(16).stacked ? 'stacked' : 'inline';
  }
  expect(renderToStaticMarkup(createElement(Layout))).toBe('stacked');
});
