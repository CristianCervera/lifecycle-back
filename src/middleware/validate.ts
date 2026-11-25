import type { ZodType, ZodTypeDef } from 'zod';
import { badRequest } from '../lib/errors.js';

/** Parses `data` with `schema` or throws a 400 VALIDATION_ERROR with field errors. */
export function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw badRequest('VALIDATION_ERROR', result.error.flatten().fieldErrors);
  return result.data;
}
