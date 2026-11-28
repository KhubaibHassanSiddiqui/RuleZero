// TEST ONLY. Starts the real built LegacyMart (run `pnpm build` first) behind a proxy that records
// every request it receives. Nothing here imports target code.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, request as forward, type Server } from 'node:http';
import { join, resolve } from 'node:path';

export async function listen(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

export function shut(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((done) => {
    server.close(() => {
      done();
    });
  });
}

/** `handoffOrigin`: the one origin LegacyMart's hand-off page may answer; by default the page is absent. */
export async function startBuiltTarget(options: { handoffOrigin?: string } = {}) {
  const probe = createServer();
  const targetPort = await listen(probe);
  await shut(probe);
  /** "METHOD /path" of every request the target received. */
  const arrived: string[] = [];
  const proxy = createServer((incoming, outgoing) => {
    arrived.push(`${incoming.method ?? ''} ${incoming.url ?? ''}`);
    const upstream = forward(
      { host: 'localhost', port: targetPort, path: incoming.url, method: incoming.method, headers: incoming.headers },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(outgoing);
      },
    );
    upstream.on('error', () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  const origin = `http://localhost:${await listen(proxy)}`;

  const directory = resolve('apps/target');
  const inherited = Object.fromEntries(
    ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]]],
    ),
  );
  const child = spawn(
    process.execPath,
    [join(directory, 'node_modules/next/dist/bin/next'), 'start', '--port', String(targetPort)],
    {
      cwd: directory,
      // Every variable the target reads is set here, so a local env file cannot supply one.
      env: {
        ...inherited,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        TARGET_PUBLIC_ORIGIN: origin,
        TARGET_CHALLENGE_KEY: randomBytes(32).toString('base64'),
        RULEZERO_PUBLIC_ORIGIN: options.handoffOrigin ?? '',
        LITELLM_API_KEY: '',
        UPSTASH_REDIS_REST_TOKEN: '',
        KV_REST_API_TOKEN: '',
        SESSION_SIGNING_SECRET: '',
        VERCEL: '',
        VERCEL_ENV: '',
      },
      stdio: ['ignore', 'ignore', 'ignore'],
    },
  );

  const stop = async () => {
    child.kill();
    await shut(proxy);
  };
  const deadline = Date.now() + 60_000;
  for (;;) {
    const healthy = await fetch(`http://localhost:${targetPort}/api/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) break;
    if (Date.now() > deadline || child.exitCode !== null) {
      await stop();
      throw new Error('the built target did not start; run `pnpm build` first');
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  return { origin, arrived, stop };
}
