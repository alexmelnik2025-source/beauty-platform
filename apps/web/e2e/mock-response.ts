import openapi from '../../../packages/api-client/openapi.json';

type Schema = {
  type?: string;
  nullable?: boolean;
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  exclusiveMinimum?: boolean;
  maximum?: number;
  required?: string[];
  properties?: Partial<Record<string, Schema>>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
};

function problem(schema: Schema, value: unknown, path: string): string | undefined {
  if (value === null && schema.nullable) return;
  if (schema.enum && !schema.enum.includes(value)) return path + ': unexpected enum value';

  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) {
    const errors = variants.map((variant) => problem(variant, value, path));
    const matches = errors.filter((error) => !error).length;
    if (!matches) return errors.join(' or ');
    if (schema.oneOf && matches > 1) return path + ': multiple matching variants';
  }

  if (schema.type === 'array') {
    if (!Array.isArray(value)) return path + ': expected array';
    if (schema.items) {
      for (const [index, item] of value.entries()) {
        const error = problem(schema.items, item, path + '[' + index + ']');
        if (error) return error;
      }
    }
  } else if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return path + ': expected object';
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(record, key) || record[key] === undefined)
        return path + '.' + key + ': missing required field';
    }
    for (const [key, child] of Object.entries(record)) {
      if (child === undefined) continue;
      const field = schema.properties?.[key] ?? schema.additionalProperties;
      if (field === false) return path + '.' + key + ': unexpected field';
      if (typeof field === 'object') {
        const error = problem(field, child, path + '.' + key);
        if (error) return error;
      }
    }
  } else if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value))
      return path + ': expected ' + schema.type;
    if (schema.type === 'integer' && !Number.isInteger(value)) return path + ': expected integer';
    if (schema.minimum !== undefined && value < schema.minimum)
      return path + ': below minimum ' + schema.minimum;
    if (schema.exclusiveMinimum && value === schema.minimum)
      return path + ': must exceed ' + schema.minimum;
    if (schema.maximum !== undefined && value > schema.maximum)
      return path + ': exceeds maximum ' + schema.maximum;
  } else if (schema.type && typeof value !== schema.type) {
    return path + ': expected ' + schema.type;
  } else if (
    typeof value === 'string' &&
    schema.pattern &&
    !new RegExp(schema.pattern).test(value)
  ) {
    return path + ': does not match schema pattern';
  }
}

/**
 * Use the component named by the response's $ref in packages/api-client/openapi.json:
 * route.fulfill({ json: checkedJson('AppointmentDetail', visit) }).
 * Checks required fields, types, enums, patterns and numeric bounds before sending.
 * A missing field is reported with its path, e.g. Calendar.appointments[0].staff.id.
 * Leave deliberately broken responses in error-recovery tests unwrapped.
 */
export function checkedJson<T>(name: keyof typeof openapi.components.schemas, json: T): T {
  const schema = openapi.components.schemas[name];
  if (!schema) throw new Error('Unknown response schema: ' + name);
  const error = problem(schema, json, name);
  if (error) throw new Error('Invalid mock response: ' + error);
  return json;
}
