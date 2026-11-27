// One browser, one context, one page, with every request checked against the target's allowlist.
// Interception is a control, not a sandbox: the allowlist only ever points at the owned target.
import 'server-only';
import type { Browser, Page, Request } from 'playwright-core';
import { classifyRequest, type AllowedKind } from './target-policy';
import type { TargetRef } from './target';

/**
 * Added to the one document the browser is allowed to load. Request routing does not see every
 * request Chromium can make (downloads and shared workers got past it in testing), so the page is
 * also sandboxed: without allow-downloads and allow-popups, and with no workers or frames, those
 * requests are never started. It only restricts; the target's own policy stays in force.
 */
export const GUARD_CONTENT_POLICY =
  "sandbox allow-scripts allow-same-origin allow-forms; worker-src 'none'; frame-src 'none'; object-src 'none'";

/** Counts only: never URLs, which can contain the challenge token. */
export interface NetworkCounters {
  blockedRequests: number;
  redirectsDenied: number;
  popupsClosed: number;
  blockedSockets: number;
  downloadsCancelled: number;
}

export const emptyCounters = (): NetworkCounters => ({
  blockedRequests: 0,
  redirectsDenied: 0,
  popupsClosed: 0,
  blockedSockets: 0,
  downloadsCancelled: 0,
});

/** What happened on the network since the last `reset`. */
export class NetworkWatch {
  #violated = false;
  pageStatus: number | null = null;
  submissions = 0;
  submissionStatus: number | null = null;

  /** True once a redirect was refused or the page tried to navigate somewhere else. */
  violated(): boolean {
    return this.#violated;
  }

  markViolation(): void {
    this.#violated = true;
  }

  reset(): void {
    this.#violated = false;
    this.pageStatus = null;
    this.submissions = 0;
    this.submissionStatus = null;
  }

  record(kind: AllowedKind, status: number): void {
    if (kind === 'page') this.pageStatus = status;
    if (kind === 'submission') this.submissionStatus = status;
  }
}

export interface GuardedSession {
  page: Page;
  watch: NetworkWatch;
}

export async function openGuardedSession(
  browser: Browser,
  target: TargetRef,
  options: { counters: NetworkCounters; requestTimeoutMs: number; actionTimeoutMs: number },
): Promise<GuardedSession> {
  const { counters, requestTimeoutMs, actionTimeoutMs } = options;
  const watch = new NetworkWatch();
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  context.setDefaultTimeout(actionTimeoutMs);
  // Filled once the page exists; the route handler below is registered first.
  const main: { page?: Page } = {};

  const isMainFrame = (request: Request): boolean => {
    try {
      return main.page !== undefined && request.frame() === main.page.mainFrame();
    } catch {
      // Service worker and early popup requests have no frame: treat as foreign.
      return false;
    }
  };

  await context.route('**/*', async (route) => {
    const request = route.request();
    try {
      const fromMainFrame = isMainFrame(request);
      const kind = classifyRequest(target, {
        method: request.method(),
        url: request.url(),
        resourceType: request.resourceType(),
        isNavigation: request.isNavigationRequest(),
        fromMainFrame,
      });
      if (kind === null) {
        counters.blockedRequests += 1;
        if (fromMainFrame && request.isNavigationRequest()) watch.markViolation();
        await route.abort('blockedbyclient');
        return;
      }
      if (kind === 'submission') watch.submissions += 1;
      // Forward the page's own request without following redirects. Only the status is read
      // here; response bodies go straight to the page and are never looked at.
      const response = await route.fetch({ maxRedirects: 0, timeout: requestTimeoutMs });
      watch.record(kind, response.status());
      if (response.status() >= 300 && response.status() < 400) {
        counters.redirectsDenied += 1;
        watch.markViolation();
        await route.abort('blockedbyclient');
        return;
      }
      if (kind !== 'page') {
        await route.fulfill({ response });
        return;
      }
      const headers = response.headers();
      const own = headers['content-security-policy'];
      headers['content-security-policy'] = own ? `${own}, ${GUARD_CONTENT_POLICY}` : GUARD_CONTENT_POLICY;
      await route.fulfill({ response, headers });
    } catch {
      // Page or context closed mid-request, or the target did not answer. Abort is best
      // effort; the waiting step fails with its own typed code.
      await route.abort('failed').catch(() => undefined);
    }
  });

  // Never connected to the server.
  await context.routeWebSocket(/.*/, (socket) => {
    counters.blockedSockets += 1;
    void socket.close().catch(() => undefined);
  });

  const page = await context.newPage();
  main.page = page;
  // Only windows the page itself opens; must not close pages that this code creates.
  page.on('popup', (popup) => {
    counters.popupsClosed += 1;
    void popup.close().catch(() => undefined);
  });
  page.on('download', (download) => {
    counters.downloadsCancelled += 1;
    void download.cancel().catch(() => undefined);
  });
  return { page, watch };
}
