import type { Dict } from './pl';

/**
 * American wording is not a language of its own: only the words that differ from `en` are written
 * down (enUS.ts), and a word renamed there stops compiling here. A list is given whole.
 */
export type American<T> = T extends string
  ? string
  : T extends readonly unknown[]
    ? { readonly [K in keyof T]: American<T[K]> }
    : { readonly [K in keyof T]?: American<T[K]> };

function merged(words: unknown, own: unknown): unknown {
  if (typeof own !== 'object' || own === null || Array.isArray(own)) return own;
  const usual = words as Record<string, unknown>;
  return {
    ...usual,
    ...Object.fromEntries(
      Object.entries(own).map(([key, word]) => [key, merged(usual[key], word)]),
    ),
  };
}

export const americanWords = <T>(words: T, own: American<T>): T => merged(words, own) as T;

/** "Dane osobowe (RODO)" → "Dane osobowe": a salon in the USA is not under the European rules. */
const noLaw = (text = '') => text.replace(/ \([^()\p{Ll}]+\)/u, '');

/** The cabinet of a salon in the USA in any language: no European law in the labels. */
export const withoutGdpr = (t: Dict): Dict => ({
  ...t,
  clients: {
    ...t.clients,
    privacy: noLaw(t.clients.privacy),
    anonymized: noLaw(t.clients.anonymized),
  },
  history: {
    ...t.history,
    actions: {
      ...t.history.actions,
      'customer.exported': noLaw(t.history.actions['customer.exported']),
      'customer.anonymized': noLaw(t.history.actions['customer.anonymized']),
    },
  },
});

/** The address of a salon being set up in the USA, before its cabinet is open. */
export const US_ADDRESS = {
  address: 'Street address, apt/suite',
  postalCode: 'ZIP code',
  postalCodeInvalid: 'Check the ZIP code.',
} as const;
