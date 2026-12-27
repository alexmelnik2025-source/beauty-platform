import { HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppException } from './app-exception';
import { storable } from './same-text';

const refused = (path: string): AppException =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Request validation failed', [
    { path, message: 'must not contain the NUL character' },
  ]);

/**
 * PostgreSQL keeps no NUL character: a request with one anywhere in its address or JSON body is
 * refused before any code sees it. Half of an emoji (a text cut in the middle of one) is dropped:
 * JSON columns refuse it, and the person who typed the text cannot see it. Header values need no
 * check, Node refuses a NUL there itself.
 */
export function textInputMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const [path = '', query = ''] = req.originalUrl.split(/\?(.*)/s);
  if (path.includes('%00')) throw refused('path');
  if (query.includes('%00')) {
    const name = [...new URLSearchParams(query)].find((pair) => pair.join('').includes('\0'))?.[0];
    throw refused(name?.replaceAll('\0', '') || 'query');
  }
  // Without recursion: the body may be nested as deep as its size allows.
  const left: { value: object; path: string }[] = [];
  const visit = (value: unknown, at: string) => {
    if (value && typeof value === 'object') left.push({ value, path: at });
  };
  visit(Buffer.isBuffer(req.body) ? null : req.body, '');
  for (let node = left.pop(); node; node = left.pop()) {
    const fields = node.value as Record<string, unknown>;
    for (const [key, value] of Object.entries(fields)) {
      const at = node.path ? `${node.path}.${key}` : key;
      if (key.includes('\0')) throw refused(node.path || 'body');
      if (typeof value !== 'string') visit(value, at);
      else if (value.includes('\0')) throw refused(at);
      else if (/\p{Cs}/u.test(value)) fields[key] = storable(value);
    }
  }
  next();
}
