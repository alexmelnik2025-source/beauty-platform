import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { contactFieldProblem } from '../src/clientContacts';
import { clientSearchText } from '../src/clients';

describe('client list searches', () => {
  it.each([
    ['  łUKASZ ŻÓŁĆ  '.normalize('NFD'), 'łUKASZ ŻÓŁĆ'],
    [' +48\u00a0600 100‑200 ', '+48600100200'],
    ['VIP  2–3', 'VIP  2–3'],
    ['100 20', '10020'],
    ['100–20', '10020'],
    ['600—100', '600100'],
    [' ola+48@example.org ', 'ola+48@example.org'],
    [' \t ', ''],
  ])('prepares %j for the customer endpoint', (input, query) => {
    expect(clientSearchText(input)).toBe(query);
  });
});

describe('contact validation from the server', () => {
  it.each(['name', 'phone', 'email'])('identifies the %s input', (field) => {
    const details = [
      { path: 'version', message: 'invalid' },
      { path: field, message: 'invalid' },
    ];
    expect(contactFieldProblem(new ApiError(400, 'invalid', 'VALIDATION_ERROR', details))).toBe(
      field,
    );
  });

  it('leaves network, duplicate and unrelated validation errors to their own handlers', () => {
    const phone = [{ path: 'phone', message: 'invalid' }];
    expect(contactFieldProblem(new TypeError('network'))).toBeNull();
    expect(
      contactFieldProblem(new ApiError(409, 'duplicate', 'CUSTOMER_PHONE_EXISTS', phone)),
    ).toBeNull();
    expect(
      contactFieldProblem(
        new ApiError(400, 'invalid', 'VALIDATION_ERROR', [{ path: 'version', message: 'invalid' }]),
      ),
    ).toBeNull();
  });
});
