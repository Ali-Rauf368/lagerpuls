import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}
export const fail = (status: number, message: string, details?: unknown): never => { throw new HttpError(status, message, details); };

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) return void res.status(400).json({ error: 'Validation failed', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message, details: err.details });
  // Postgres constraint violations
  const code = (err as { code?: string }).code;
  if (code === '23505') return void res.status(409).json({ error: 'Already exists', details: (err as { detail?: string }).detail });
  if (code === '23503') return void res.status(409).json({ error: 'Referenced record missing or still in use' });
  if (code === '23514') return void res.status(409).json({ error: 'Business rule violated', details: (err as { constraint?: string }).constraint });
  req.log?.error(err);
  res.status(500).json({ error: 'Internal server error' });
};
