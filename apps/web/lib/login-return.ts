import { useEffect, useState } from 'react';

/** Only a local, language-prefixed path can be used after sign-in. */
export function loginReturn(search: string): string | null {
  const next = new URLSearchParams(search).get('next');
  return next && /^\/[a-z]{2}\//.test(next) ? next : null;
}

/** Carry the destination across auth pages without copying unrelated query fields. */
export function useLoginQuery() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    setNext(loginReturn(window.location.search));
  }, []);

  return (fields?: Record<string, string>) => {
    const query = new URLSearchParams(fields);
    if (next) query.set('next', next);
    return query.size ? '?' + query.toString() : '';
  };
}
