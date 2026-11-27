// Real local Chromium against throwaway hostile servers (part of `pnpm test:e2e`).
import { createServer, type RequestListener, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { runBrowserSpike } from '../../src/server/infrastructure/browser/spike';

let server: Server | undefined;

async function serve(listener: RequestListener): Promise<string> {
  const created = createServer(listener);
  server = created;
  await new Promise<void>((resolve) => created.listen(0, 'localhost', resolve));
  const address = created.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return `http://localhost:${address.port}`;
}

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

describe('browser spike failure handling', () => {
  it('denies a redirect and never requests the redirect destination', async () => {
    const seen: string[] = [];
    const origin = await serve((request, response) => {
      seen.push(request.url ?? '');
      response.writeHead(302, { location: '/editor' }).end();
    });
    const report = await runBrowserSpike(origin, AbortSignal.timeout(30_000));
    expect(report).toMatchObject({ ok: false, code: 'TARGET_BLOCKED', stage: 'open' });
    expect(seen).toEqual(['/spike']);
  });

  it('cancels a hung page promptly', async () => {
    const origin = await serve(() => undefined);
    const started = Date.now();
    const report = await runBrowserSpike(origin, AbortSignal.timeout(3_000));
    expect(report).toMatchObject({ ok: false, code: 'CANCELLED' });
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it('reports an unsupported form instead of inventing a result', async () => {
    const origin = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>nothing here</h1>');
    });
    const report = await runBrowserSpike(origin, AbortSignal.timeout(40_000));
    expect(report).toMatchObject({ ok: false, code: 'TARGET_TIMEOUT', stage: 'submit' });
  });
});
