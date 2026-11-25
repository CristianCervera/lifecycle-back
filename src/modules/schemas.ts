import { z } from 'zod';
import { isValidIsoDate } from '../domain/dates.js';

export const isoDate = z.string().refine(isValidIsoDate, 'Invalid date (YYYY-MM-DD)');
export const email = z.string().trim().toLowerCase().email().max(255);
export const password = z
  .string()
  .min(8)
  .max(128)
  .regex(/[A-Za-z]/, 'Must contain a letter')
  .regex(/\d/, 'Must contain a number');
export const locale = z.enum(['en', 'es']);
export const name = z.string().trim().min(1).max(100);
export const uuid = z.string().uuid();
