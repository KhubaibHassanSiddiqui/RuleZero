// The error format of docs/06, safe response headers and bounded request reading. A message is a
// fixed sentence: nothing from a request, storage, a provider or an exception is echoed.
import { randomUUID } from 'node:crypto';

export const MAX_BODY_BYTES = 16_384;

/** Run data is never cached, and without CORS headers no other origin can read it. */
const HEADERS = { 'cache-control': 'no-store', vary: 'Cookie' } as const;

export const reply = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers: { ...HEADERS, ...headers } });

const ERRORS = {
  INVALID_INPUT: { status: 400, message: 'The request is not valid.', retryable: false },
  ORIGIN_DENIED: { status: 403, message: 'The request is not allowed.', retryable: false },
  NOT_FOUND: { status: 404, message: 'The run is not available.', retryable: false },
  CONFLICT: { status: 409, message: 'The request conflicts with the current state.', retryable: false },
  BUSY: { status: 429, message: 'Another execution is in progress. Try again shortly.', retryable: true },
  RATE_LIMIT: { status: 429, message: 'Too many requests. Try again later.', retryable: true },
  // No number about any budget or allowance is ever stated.
  BUDGET_EXCEEDED: { status: 429, message: 'This limit has been reached.', retryable: false },
  NOT_READY: { status: 503, message: 'The service is not accepting this request.', retryable: true },
  STORAGE_UNAVAILABLE: { status: 503, message: 'Storage is temporarily unavailable.', retryable: true },
  INTERNAL: { status: 500, message: 'The request could not be completed.', retryable: false },
} as const;

export type ErrorCode = keyof typeof ERRORS;

export function errorBody(code: string, message: string, retryable: boolean) {
  return { error: { code, message, retryable, requestId: randomUUID() } };
}

export function failure(code: ErrorCode, override: { status?: number; message?: string } = {}): Response {
  const { status, message, retryable } = ERRORS[code];
  return reply(errorBody(code, override.message ?? message, retryable), override.status ?? status);
}

/** The parsed JSON body, or undefined when it is not JSON of at most `MAX_BODY_BYTES`. */
export async function readJsonBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    // An aborted upload and malformed JSON are both simply invalid input.
    return undefined;
  }
}

export const isJsonRequest = (request: Request): boolean =>
  /^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '');
