// TEMPORARY Phase 2 diagnostic endpoints: off by default, fixed behaviour, minimal logging.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DIAGNOSTIC_DELAY_MS, handleDiagnostic } from '../../src/server/diagnostics';

const enabled = { TARGET_DIAGNOSTICS: 'enabled' };
const kinds = ['redirect', 'delay', 'sink'] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('target diagnostics', () => {
  it.each([{}, { TARGET_DIAGNOSTICS: '' }, { TARGET_DIAGNOSTICS: 'true' }, { TARGET_DIAGNOSTICS: 'Enabled' }])(
    'answers 404 and logs nothing for %j',
    async (env) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      for (const kind of kinds) expect((await handleDiagnostic(kind, randomUUID(), env, 0)).status).toBe(404);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each(['', 'abc', '../editor', 'https://evil.example', `${randomUUID()}x`, randomUUID().toUpperCase()])(
    'refuses the probe %j even when enabled',
    async (probe) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      for (const kind of kinds) expect((await handleDiagnostic(kind, probe, enabled, 0)).status).toBe(404);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it('redirects only to its own sink and logs just the kind and probe', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const probe = randomUUID();
    const response = await handleDiagnostic('redirect', probe, enabled, 0);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`/api/diagnostics/sink/${probe}`);
    expect(log.mock.calls).toEqual([[JSON.stringify({ event: 'target_diag_redirect', probe })]]);
  });

  it('delays by a fixed time', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(DIAGNOSTIC_DELAY_MS).toBe(20_000);
    const started = Date.now();
    expect((await handleDiagnostic('delay', randomUUID(), enabled, 150)).status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
  });
});
