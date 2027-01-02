import { useEffect, useState } from 'react';

/** Only a local, language-prefixed path can be used after sign-in. */
export function loginReturn(next: string | null): string | null {
  return next && /^\/[a-z]{2}\//.test(next) ? next : null;
}

/** Carry the destination across auth pages without copying unrelated query fields. */
export function useLoginQuery() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    setNext(loginReturn(new URLSearchParams(window.location.search).get('next')));
  }, []);

  return loginQueryFor(next);
}

export function loginQueryFor(next: string | null) {
  return (fields?: Record<string, string>) => {
    const query = new URLSearchParams(fields);
    if (next) query.set('next', next);
    return query.size ? '?' + query.toString() : '';
  };
}
