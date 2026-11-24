import type { ErrorCode } from './types.js';

export interface AnonGTOErrorInit {
  status?: number | null;
  code?: ErrorCode | null;
  headers?: Headers;
  body?: unknown;
  cause?: unknown;
}

/** Base class of every error the client throws. */
export class AnonGTOError extends Error {
  /** The HTTP status; null when no response arrived. */
  readonly status: number | null;
  /** The API's error code, e.g. "invalid_range" or "quota_exceeded" (`message` is the API's message, unprefixed). */
  readonly code: ErrorCode | null;
  /** The response headers (empty when no response arrived). */
  readonly headers: Headers;
  /** The X-Request-Id header, when the server sent one. */
  readonly requestId: string | null;
  /** The parsed JSON body, when there was one. */
  readonly body: unknown;

  constructor(message: string, init: AnonGTOErrorInit = {}) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = new.target.name;
    this.status = init.status ?? null;
    this.code = init.code ?? null;
    this.headers = init.headers ?? new Headers();
    this.requestId = this.headers.get('x-request-id');
    this.body = init.body;
  }
}

/** The request never got an answer (DNS, refused connection, reset). */
export class APIConnectionError extends AnonGTOError {}
/** The request took longer than the timeout. */
export class APITimeoutError extends APIConnectionError {}
/** 401: no key, or an unknown, expired or revoked one (code "missing_api_key" when none was set). */
export class AuthenticationError extends AnonGTOError {}
/** 403: the key may not do this (forbidden, not_in_plan). */
export class PermissionDeniedError extends AnonGTOError {}
/** 404: no such batch (for this key) or route. */
export class NotFoundError extends AnonGTOError {}
/** 400, 413 or 422: the body is wrong, too large, or the spot cannot be answered. */
export class InvalidRequestError extends AnonGTOError {}
/** 500 or any other unexpected status. */
export class InternalServerError extends AnonGTOError {}

const retryAfterOf = (h: Headers): number | null => {
  const v = h.get('retry-after');
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, n) : null;
};

/**
 * 429. `code` tells the cases apart: "rate_limited" (too fast; retried after Retry-After), "quota_exceeded" (the daily
 * quota or lifetime cap is used; never retried), "too_many_batches".
 */
export class RateLimitError extends AnonGTOError {
  /** Seconds, from Retry-After. */
  readonly retryAfter: number | null;
  constructor(message: string, init: AnonGTOErrorInit = {}) {
    super(message, init);
    this.retryAfter = retryAfterOf(this.headers);
  }
  get quotaExceeded(): boolean {
    return this.code === 'quota_exceeded';
  }
  get rateLimited(): boolean {
    return this.code === 'rate_limited';
  }
}

/** 503 or 504: busy, timeout or not_ready. "busy" and 504 are retried. */
export class ServiceUnavailableError extends AnonGTOError {
  readonly retryAfter: number | null;
  constructor(message: string, init: AnonGTOErrorInit = {}) {
    super(message, init);
    this.retryAfter = retryAfterOf(this.headers);
  }
}

/** The typed error for a non-2xx response. */
export function errorFor(status: number, body: unknown, headers: Headers): AnonGTOError {
  let code: ErrorCode | null = null;
  let message = `HTTP ${status}`;
  const e = (body as { error?: unknown } | null)?.error;
  if (e && typeof e === 'object') {
    const { code: c, message: m } = e as { code?: unknown; message?: unknown };
    if (typeof c === 'string') code = c;
    if (typeof m === 'string' && m) message = m;
  } else if (typeof e === 'string') message = e;
  const init = { status, code, headers, body };
  if (status === 401) return new AuthenticationError(message, init);
  if (status === 403) return new PermissionDeniedError(message, init);
  if (status === 404) return new NotFoundError(message, init);
  if (status === 400 || status === 413 || status === 422) return new InvalidRequestError(message, init);
  if (status === 429) return new RateLimitError(message, init);
  if (status === 503 || status === 504) return new ServiceUnavailableError(message, init);
  return new InternalServerError(message, init);
}
