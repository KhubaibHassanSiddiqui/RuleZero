import 'server-only';
import type { Browser } from 'playwright-core';

// Only what a browser process needs to start. Never spread process.env: it holds secrets.
const BROWSER_ENV_NAMES = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LD_LIBRARY_PATH',
  'FONTCONFIG_PATH',
  'SystemRoot',
  'LOCALAPPDATA',
  'USERPROFILE',
] as const;

export function browserProcessEnv(source: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of BROWSER_ENV_NAMES) {
    const value = source[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export const isServerless = (): boolean => Boolean(process.env['VERCEL']);

export async function launchBrowser(): Promise<Browser> {
  // Loaded only here: every API route imports this module, and only the routes that launch a browser
  // have playwright-core's run-time files (next.config.ts).
  const { chromium } = await import('playwright-core');
  if (!isServerless()) {
    // Local development uses the browser installed by `playwright install chromium`.
    return chromium.launch({ headless: true, timeout: 15_000, env: browserProcessEnv(process.env) });
  }
  const { default: serverlessChromium } = await import('@sparticuz/chromium');
  // executablePath() unpacks to /tmp and sets library variables, so read env afterwards.
  const executablePath = await serverlessChromium.executablePath();
  return chromium.launch({
    executablePath,
    args: serverlessChromium.args,
    headless: true,
    timeout: 15_000,
    env: browserProcessEnv(process.env),
  });
}
