// The one way the browser talks to the RuleZero API (docs/17). Every reply, success or error, is
// validated here, and a failure keeps its kind: a refusal the server made is not the same as a reply
// that never arrived, because only the first says that nothing happened.
import { z } from 'zod';
import { runEventSchema } from '../../shared/contract/events';
import type { ExperimentInput } from '../../shared/contract/experiment-input';
import { runExportSchema } from '../../shared/contract/export';
import { runSnapshotSchema, type RunSnapshot } from '../../shared/contract/snapshot';
import { dateTimeSchema, uuidSchema } from '../../shared/contract/wire';

export type ApiFailure =
  /** The server answered with its error format. */
  | {
      readonly kind: 'api';
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly requestId: string;
      readonly retryable: boolean;
    }
  /** No reply: whether the server acted is unknown. */
  | { readonly kind: 'network' }
  /** A reply that is not what docs/17 describes. Nothing in it is used. */
  | { readonly kind: 'invalid'; readonly status: number };

export type ApiResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly failure: ApiFailure };

export const SESSION_REQUIRED_MESSAGE = 'A valid session is required.';

export const needsSession = (failure: ApiFailure): boolean =>
  failure.kind === 'api' && failure.code === 'ORIGIN_DENIED' && failure.message === SESSION_REQUIRED_MESSAGE;

const errorSchema = z.object({
  error: z.object({
    code: z.string().max(80),
    message: z.string().max(300),
    retryable: z.boolean(),
    requestId: z.string().max(80),
  }),
});

const readySchema = z.strictObject({ ready: z.literal(true) });
const healthSchema = z.strictObject({ status: z.literal('ok'), paused: z.boolean() });
const challengeSchema = z.strictObject({ challengeUrl: z.string().min(1).max(512), expiresAt: dateTimeSchema });
const createdSchema = z.strictObject({ runId: uuidSchema, status: z.literal('QUEUED') });
const statusSchema = z.strictObject({ status: runSnapshotSchema.shape.status });
const eventPageSchema = z.strictObject({
  events: z.array(runEventSchema).max(100),
  nextAfter: z.number().int().min(0).max(1_000),
  hasMore: z.boolean(),
});
const comparisonSchema = z.strictObject({
  actualCents: z.number().int().min(0).max(1_000_000),
  predictedCents: z.number().int().min(0).max(1_000_000),
  differenceCents: z.number().int().min(-1_000_000).max(1_000_000),
  match: z.boolean(),
  observationId: uuidSchema,
});

export type NewChallenge = z.infer<typeof challengeSchema>;
export type EventPage = z.infer<typeof eventPageSchema>;
export type Comparison = z.infer<typeof comparisonSchema>;

/** `200` carries the snapshot, `202` only the status of a run that is already executing. */
export type ExecuteReply =
  | { readonly kind: 'snapshot'; readonly snapshot: RunSnapshot }
  | { readonly kind: 'active'; readonly status: RunSnapshot['status'] };

export interface ExportFile {
  readonly document: z.infer<typeof runExportSchema>;
  /** The reply exactly as received, for the download. */
  readonly body: string;
  /** From the server's content-disposition header. */
  readonly filename: string | null;
}

const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

export function filenameOf(header: string | null): string | null {
  const name = header === null ? undefined : /^attachment;\s*filename="([^"]+)"$/i.exec(header)?.[1];
  return name !== undefined && SAFE_FILENAME.test(name) ? name : null;
}

/** Client deadlines, each longer than the server's own for that route. Execute has none: it is held. */
const READ_TIMEOUT_MS = 15_000;
const MUTATION_TIMEOUT_MS = 20_000;
const COMPARE_TIMEOUT_MS = 100_000;

export interface ApiClientOptions {
  readonly fetch?: typeof globalThis.fetch;
}

type Exchange = { readonly status: number; readonly body: string; readonly headers: Headers };

export function createApiClient(options: ApiClientOptions = {}) {
  const send = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));

  async function exchange(path: string, init: RequestInit): Promise<Exchange | null> {
    try {
      const response = await send(path, { ...init, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
      // A connection lost while the body is read is also a lost reply.
      return { status: response.status, body: await response.text(), headers: response.headers };
    } catch {
      return null;
    }
  }

  const json = (text: string): unknown => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  };

  const failureOf = (reply: Exchange): ApiFailure => {
    const parsed = errorSchema.safeParse(json(reply.body));
    return parsed.success && reply.status >= 400
      ? { kind: 'api', status: reply.status, ...parsed.data.error }
      : { kind: 'invalid', status: reply.status };
  };

  async function request<T>(
    path: string,
    init: RequestInit,
    expected: number,
    schema: z.ZodType<T>,
  ): Promise<ApiResult<T>> {
    const reply = await exchange(path, init);
    if (!reply) return { ok: false, failure: { kind: 'network' } };
    if (reply.status !== expected) return { ok: false, failure: failureOf(reply) };
    const parsed = schema.safeParse(json(reply.body));
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, failure: { kind: 'invalid', status: reply.status } };
  }

  const withDeadline = (ms: number, signal?: AbortSignal): AbortSignal =>
    signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

  const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

  const run = (runId: string) => `/api/runs/${encodeURIComponent(runId)}`;

  return {
    session: () =>
      request('/api/session', { ...post({}), signal: withDeadline(MUTATION_TIMEOUT_MS) }, 200, readySchema),

    /** `503` without a body in the error format means unavailable. */
    async health(): Promise<'available' | 'paused' | 'unavailable'> {
      const result = await request(
        '/api/health',
        { method: 'GET', signal: withDeadline(READ_TIMEOUT_MS) },
        200,
        healthSchema,
      );
      return result.ok ? (result.data.paused ? 'paused' : 'available') : 'unavailable';
    },

    createChallenge: () =>
      request('/api/challenges', { ...post({}), signal: withDeadline(MUTATION_TIMEOUT_MS) }, 201, challengeSchema),

    createRun: (targetUrl: string, idempotencyKey: string) =>
      request(
        '/api/runs',
        {
          ...post({ targetUrl, mode: 'ui' }, { 'idempotency-key': idempotencyKey }),
          signal: withDeadline(MUTATION_TIMEOUT_MS),
        },
        202,
        createdSchema,
      ),

    async execute(runId: string): Promise<ApiResult<ExecuteReply>> {
      const reply = await exchange(`${run(runId)}/execute`, post({}));
      if (!reply) return { ok: false, failure: { kind: 'network' } };
      if (reply.status === 200) {
        const parsed = runSnapshotSchema.safeParse(json(reply.body));
        if (parsed.success) return { ok: true, data: { kind: 'snapshot', snapshot: parsed.data } };
      }
      if (reply.status === 202) {
        const parsed = statusSchema.safeParse(json(reply.body));
        if (parsed.success) return { ok: true, data: { kind: 'active', status: parsed.data.status } };
      }
      return { ok: false, failure: failureOf(reply) };
    },

    async snapshot(runId: string, signal?: AbortSignal): Promise<ApiResult<RunSnapshot>> {
      const result = await request(
        run(runId),
        { method: 'GET', signal: withDeadline(READ_TIMEOUT_MS, signal) },
        200,
        runSnapshotSchema,
      );
      return result.ok && result.data.runId !== runId
        ? { ok: false, failure: { kind: 'invalid', status: 200 } }
        : result;
    },

    async events(runId: string, after: number, signal?: AbortSignal): Promise<ApiResult<EventPage>> {
      const result = await request(
        `${run(runId)}/events?after=${after}`,
        { method: 'GET', signal: withDeadline(READ_TIMEOUT_MS, signal) },
        200,
        eventPageSchema,
      );
      return result.ok && result.data.events.some((event) => event.runId !== runId)
        ? { ok: false, failure: { kind: 'invalid', status: 200 } }
        : result;
    },

    cancel: (runId: string) =>
      request(`${run(runId)}/cancel`, { ...post({}), signal: withDeadline(MUTATION_TIMEOUT_MS) }, 202, statusSchema),

    compare: (runId: string, input: ExperimentInput) =>
      request(
        `${run(runId)}/compare`,
        { ...post(input), signal: withDeadline(COMPARE_TIMEOUT_MS) },
        200,
        comparisonSchema,
      ),

    /** The server's document, validated, with its exact bytes and filename. */
    async exportRun(runId: string): Promise<ApiResult<ExportFile>> {
      const reply = await exchange(`${run(runId)}/export`, {
        method: 'GET',
        signal: withDeadline(READ_TIMEOUT_MS),
      });
      if (!reply) return { ok: false, failure: { kind: 'network' } };
      if (reply.status !== 200) return { ok: false, failure: failureOf(reply) };
      const parsed = runExportSchema.safeParse(json(reply.body));
      if (!parsed.success || parsed.data.run.runId !== runId) {
        return { ok: false, failure: { kind: 'invalid', status: 200 } };
      }
      return {
        ok: true,
        data: {
          document: parsed.data,
          body: reply.body,
          filename: filenameOf(reply.headers.get('content-disposition')),
        },
      };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
