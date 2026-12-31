import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';

const { paths } = JSON.parse(
  readFileSync(resolve(__dirname, '../../../packages/api-client/openapi.json'), 'utf8'),
);

// openapi.spec.ts checks the saved document against the registered strict Zod schemas.
// Select the schema by operation and actual HTTP status, including bodyless responses.
export function clientResponse(
  method: 'get' | 'put' | 'post',
  path: string,
  ...privateValues: string[]
) {
  const operation = paths['/v1/client/' + path][method];
  return ({ status, body, text }: Response) => {
    const response = operation.responses[status];
    expect(response, method + ' ' + path + ' ' + status).toBeDefined();
    if (status === 204) {
      expect(response.content).toBeUndefined();
      expect(text).toBe('');
      return;
    }
    const ref: string = response.content['application/json'].schema.$ref;
    expect(ref).toMatch(/^#\/components\/schemas\//);
    const schema = registeredResponseSchema(ref.slice('#/components/schemas/'.length));
    expect(schema.parse(body)).toEqual(body);
    for (const value of privateValues) expect(text).not.toContain(value);
  };
}
