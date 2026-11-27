import { describe, expect, it, vi } from 'vitest';
import { launchBrowser } from '../../src/server/infrastructure/browser/launch';
import { runBrowserSpike } from '../../src/server/infrastructure/browser/spike';

vi.mock('../../src/server/infrastructure/browser/launch', () => ({
  isServerless: () => false,
  launchBrowser: vi.fn(),
}));

const run = () => runBrowserSpike('http://localhost:1', new AbortController().signal);

describe('browser spike launch diagnostics', () => {
  it('reports the error class, runtime and run number without the message', async () => {
    const timeout = new Error('detail /var/task/secret-path');
    timeout.name = 'TimeoutError';
    vi.mocked(launchBrowser).mockRejectedValue(timeout);

    const first = await run();
    expect(first).toMatchObject({
      ok: false,
      code: 'LAUNCH_FAILED',
      stage: 'launch',
      launchMs: null,
      errorName: 'TimeoutError',
      nodeVersion: process.versions.node,
      instanceRun: 1,
    });
    expect(JSON.stringify(first)).not.toContain('secret-path');
    expect(await run()).toMatchObject({ instanceRun: 2 });
  });

  it('replaces an unusual error name', async () => {
    const odd = new Error('x');
    odd.name = 'bad name /path';
    vi.mocked(launchBrowser).mockRejectedValue(odd);
    expect(await run()).toMatchObject({ errorName: 'Unknown' });
  });
});
