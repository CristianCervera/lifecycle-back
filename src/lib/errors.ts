export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (code = 'BAD_REQUEST', details?: unknown) => new HttpError(400, code, undefined, details);
export const unauthorized = (code = 'UNAUTHORIZED') => new HttpError(401, code);
export const forbidden = (code = 'FORBIDDEN') => new HttpError(403, code);
export const notFound = (code = 'NOT_FOUND') => new HttpError(404, code);
export const conflict = (code = 'CONFLICT') => new HttpError(409, code);
export const gone = (code = 'GONE') => new HttpError(410, code);
