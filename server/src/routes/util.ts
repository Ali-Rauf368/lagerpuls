import { z } from 'zod';
export const id = z.coerce.number().int().positive();
export const paramId = (p: Record<string, unknown>) => id.parse(p.id);
export const page = z.object({ limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).default(0) });
/** Optional query-string number: '' and undefined both mean "not set". */
export const optId = z.preprocess((v) => (v === '' || v == null ? undefined : v), id.optional());
