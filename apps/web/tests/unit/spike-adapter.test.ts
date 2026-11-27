// TEMPORARY Phase 2 diagnostic request: no arbitrary destination can be expressed.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  adapterDiagnosticSchema,
  countChromiumProcesses,
  runAdapterDiagnostic,
} from '../../src/server/infrastructure/browser/spike-adapter';

const probe = randomUUID();

describe('adapter diagnostic request', () => {
  it.each(['redirect', 'timeout', 'cancel'])('accepts %s with only a probe ID', (action) => {
    expect(adapterDiagnosticSchema.safeParse({ action, probe }).success).toBe(true);
  });

  it.each([
    ['a URL on a fixed check', { action: 'redirect', probe, url: 'https://evil.example' }],
    ['a destination', { action: 'redirect', probe, location: '/editor' }],
    ['a duration', { action: 'timeout', probe, delayMs: 1 }],
    ['a path as probe', { action: 'cancel', probe: '../editor' }],
    ['an unknown action', { action: 'fetch', probe }],
    ['a selector in the mapping', { action: 'run', challengeUrl: 'x', mapping: { amountCents: '#a' } }],
  ])('rejects %s', (_label, body) => {
    expect(adapterDiagnosticSchema.safeParse(body).success).toBe(false);
  });

  it.each([
    'https://evil.example/challenge/abc',
    'https://target.example/editor',
    'https://target.example/api/challenges',
    'https://target.example/api/diagnostics/sink/abc',
    'http://169.254.169.254/challenge/abc',
  ])('refuses to open %s before any browser starts', async (challengeUrl) => {
    await expect(
      runAdapterDiagnostic(
        { action: 'inspect', challengeUrl },
        'https://target.example',
        true,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_TARGET' });
  });
});

describe('browser process count', () => {
  const nul = String.fromCharCode(0);
  const processes = new Map<string, string | null>([
    ['1', `/var/lang/bin/node${nul}server.js${nul}`],
    ['20', `/tmp/chromium${nul}--headless${nul}`],
    // Chromium can rewrite its command line with spaces.
    ['21', '/opt/ms-playwright/chrome-headless-shell --type=renderer'],
    ['22', `/usr/lib/headless_shell${nul}`],
    // Not Chromium itself, although an argument names it.
    ['23', `/bin/ls${nul}/tmp/chromium${nul}`],
    // Exited between listing and reading, and a zombie with an empty command line.
    ['24', null],
    ['25', ''],
    // Not a process directory.
    ['self', `/tmp/chromium${nul}`],
  ]);
  const table = {
    ids: () => Promise.resolve([...processes.keys()]),
    commandLine: (id: string) => {
      const found = processes.get(id);
      return typeof found === 'string' ? Promise.resolve(found) : Promise.reject(new Error('ENOENT'));
    },
  };

  it('counts only running Chromium processes, by command name', async () => {
    expect(await countChromiumProcesses(table, 'linux')).toBe(3);
  });

  it('reports unknown, not zero, where there is no /proc', async () => {
    expect(await countChromiumProcesses(table, 'win32')).toBeNull();
  });
});
