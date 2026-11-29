'use client';

// The three ways in. Nothing is requested on load except the service status; every request that
// starts something follows a click on a button that says what it does.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type SubmitEvent } from 'react';
import { explainFailure } from '../api/errors';
import { formatDateTime, shortId } from '../format';
import { HANDOFF_PATH, openHandoff } from '../handoff/popup';
import type { HeldChallenge, LaunchResult } from '../launch/launch-store';
import type { RecentRun } from '../storage';
import { checkChallengeLink } from '../target-link';
import { listingUrl, TARGET_CATALOG } from '../../shared/target-catalog';
import { Chip, ExternalLink, Notice, Problem } from './common';
import { useHealth, useHydrated, useLaunch, type Health } from './hooks';
import { launch, memory } from './runtime';

const STEP_TEXT = {
  idle: '',
  checking: 'Checking that the service is available…',
  session: 'Setting up an anonymous session…',
  challenge: 'Asking LegacyMart for a new blind challenge…',
  creating: 'Creating the run…',
} as const;

function ServiceStatus({ health, onRecheck }: Readonly<{ health: Health; onRecheck: () => void }>) {
  return (
    <div className="service" data-health={health}>
      <div aria-live="polite">
        {health === 'checking' ? <Chip>Checking service status</Chip> : null}
        {health === 'available' ? <Chip tone="neutral">Service reports ready</Chip> : null}
        {health === 'paused' ? <Chip tone="warning">Live discovery is temporarily unavailable</Chip> : null}
        {health === 'unavailable' ? <Chip tone="warning">Live discovery is temporarily unavailable</Chip> : null}
      </div>
      {health === 'available' ? (
        <p className="muted">
          This is the status of RuleZero only. A start can still be refused, and it does not show that the target is
          available.
        </p>
      ) : null}
      {health === 'paused' ? (
        <p>Runs are paused, so nothing can be started or compared. This page and existing runs can still be read.</p>
      ) : null}
      {health === 'unavailable' ? (
        <p>The service did not report ready, so nothing can be started. This page can still be read.</p>
      ) : null}
      {health === 'paused' || health === 'unavailable' ? (
        <button type="button" className="button quiet" onClick={onRecheck}>
          Check again
        </button>
      ) : null}
    </div>
  );
}

type PopupState = 'idle' | 'waiting' | 'blocked' | 'closed';

const noRuns: readonly RecentRun[] = [];
let recentCache: { text: string; runs: readonly RecentRun[] } = { text: '[]', runs: noRuns };
const recentSnapshot = (): readonly RecentRun[] => {
  const runs = memory.recentRuns();
  const text = JSON.stringify(runs);
  if (text !== recentCache.text) recentCache = { text, runs };
  return recentCache.runs;
};
const never = () => () => undefined;

export function RecentRuns() {
  const runs = useSyncExternalStore(never, recentSnapshot, () => noRuns);
  if (runs.length === 0) return null;
  return (
    <section aria-labelledby="recent-heading" className="recent">
      <h3 id="recent-heading">Your recent runs</h3>
      <p className="muted">Only run IDs are kept in this browser. Stored runs expire after about 24 hours.</p>
      <ul className="plain-list">
        {runs.map((run) => (
          <li key={run.runId}>
            <Link href={`/run/${run.runId}`}>
              Run <code>{shortId(run.runId)}</code>
            </Link>{' '}
            <span className="muted">saved {formatDateTime(new Date(run.savedAt).toISOString())}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LaunchPanel({ targetOrigin }: Readonly<{ targetOrigin: string | null }>) {
  const router = useRouter();
  const hydrated = useHydrated();
  const state = useLaunch();
  const { health, recheck, observe } = useHealth();
  const [popup, setPopup] = useState<PopupState>('idle');
  const [pasted, setPasted] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /** Read from session storage, so never in the server-rendered page. */
  const earlier = useSyncExternalStore(never, () => memory.unansweredCreateAt(), () => null);
  const [dismissed, setDismissed] = useState(false);
  const disposeHandoff = useRef<(() => void) | null>(null);
  const pasteInput = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      disposeHandoff.current?.();
    },
    [],
  );
  useEffect(() => {
    if (state.blocked) observe(state.blocked);
  }, [state.blocked, observe]);

  const busy = state.step !== 'idle';
  const stopped = health !== 'available';
  const cannotStart = !hydrated || busy || stopped || state.pending !== null;

  const go = async (start: () => Promise<LaunchResult>) => {
    setDismissed(true);
    const created = await start();
    if (created) router.push(`/run/${created.runId}`);
  };

  const openCustom = () => {
    if (!targetOrigin) return;
    disposeHandoff.current?.();
    const attempt = openHandoff(window, targetOrigin, {
      onChallenge: ({ challengeUrl, expiresAt }) => {
        setPopup('idle');
        launch.holdCustomChallenge(challengeUrl, expiresAt);
      },
      onClosed: () => {
        setPopup('closed');
      },
    });
    if (attempt.ok) {
      disposeHandoff.current = attempt.dispose;
      setPopup('waiting');
    } else setPopup('blocked');
  };

  const showPaste = () => {
    setAdvancedOpen(true);
    // After the section has opened.
    window.setTimeout(() => pasteInput.current?.focus(), 0);
  };

  const submitPasted = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!targetOrigin || cannotStart) return;
    const checked = checkChallengeLink(pasted, targetOrigin);
    if (!checked.ok) {
      setPasteError(checked.message);
      pasteInput.current?.focus();
      return;
    }
    setPasteError(null);
    const challenge: HeldChallenge = { url: checked.url, expiresAt: null, source: 'pasted' };
    void go(() => launch.startWithChallenge(challenge));
  };

  const custom = state.challenge?.source === 'custom' ? state.challenge : null;
  const problem = state.problem ? explainFailure(state.problem.failure, state.problem.context) : null;

  return (
    <section id="start" className="launch" aria-labelledby="start-heading" aria-busy={busy}>
      <h2 id="start-heading">Start a discovery</h2>
      <ServiceStatus health={health} onRecheck={() => void recheck()} />

      <p className="launch-progress" role="status">
        {STEP_TEXT[state.step]}
      </p>

      {state.pending && !busy ? (
        <Notice tone="warning" title="The reply to your last start was lost" role="alert">
          <p>
            The run may or may not exist. Sending the same request again cannot create a second one: the server returns
            the same run. It then starts the run once.
          </p>
          <div className="buttons">
            <button type="button" className="button primary" disabled={stopped} onClick={() => void go(() => launch.resendCreate())}>
              Resend the same request and start
            </button>
            <button
              type="button"
              className="button quiet"
              onClick={() => {
                launch.discardPending();
              }}
            >
              Give up on it
            </button>
          </div>
          <p className="muted">
            If you give up and a run was created, it can block a new one for up to 15 minutes.
          </p>
        </Notice>
      ) : null}

      {earlier !== null && !dismissed && !state.pending && !busy ? (
        <Notice tone="warning" title="An earlier start got no reply before this page was reloaded">
          <p>
            Its run ID cannot be recovered, because the challenge link is not stored. If a run was created and never
            started, new runs may be refused as busy for up to 15 minutes. Nothing was started again.
          </p>
        </Notice>
      ) : null}

      {problem ? (
        <Problem explanation={problem}>
          {state.challenge ? (
            <p>The unused challenge is kept on this page, so the next start does not need a new one.</p>
          ) : null}
        </Problem>
      ) : null}

      <div className="entry-grid">
        <article className="entry entry-primary">
          <h3>Instant Discovery</h3>
          <p>
            LegacyMart creates a blind pricing challenge with hidden settings, and RuleZero starts a run against it. You
            do not need to see the link.
          </p>
          <button
            type="button"
            className="button primary large"
            disabled={cannotStart}
            aria-describedby="instant-note"
            onClick={() => void go(() => launch.startInstant())}
          >
            Start Discovery
          </button>
          <p id="instant-note" className="muted">
            Starts one real run. A session may create 2 runs an hour.
          </p>
        </article>

        <article className="entry">
          <h3>Custom Blind Challenge</h3>
          <p>
            Set the hidden rules yourself on LegacyMart, in a separate window. Only the sealed challenge link comes back
            to RuleZero.
          </p>
          {targetOrigin === null ? (
            <Notice tone="warning" title="The target is not configured">
              <p>Custom and pasted challenges are not available on this deployment.</p>
            </Notice>
          ) : (
            <>
              <button
                type="button"
                className="button"
                disabled={!hydrated || busy || stopped}
                onClick={openCustom}
              >
                Open LegacyMart challenge window
              </button>
              <div aria-live="polite">
                {popup === 'waiting' ? (
                  <p>Waiting for the link from the LegacyMart window. Create the challenge there.</p>
                ) : null}
                {popup === 'blocked' ? (
                  <Notice tone="warning" title="The window was blocked">
                    <p>Allow pop-ups for this site and try again, or use the manual way below.</p>
                  </Notice>
                ) : null}
                {popup === 'closed' ? (
                  <Notice tone="warning" title="The window was closed before a link arrived">
                    <p>Open it again, or use the manual way below.</p>
                  </Notice>
                ) : null}
              </div>
              {custom ? (
                <div className="held">
                  <Chip tone="info" icon="check">
                    Challenge link received and held in memory
                  </Chip>
                  <p>
                    {custom.expiresAt ? <>It expires {formatDateTime(custom.expiresAt)}. </> : null}
                    Reloading this page discards it.
                  </p>
                  <button
                    type="button"
                    className="button primary"
                    disabled={cannotStart}
                    onClick={() => void go(() => launch.startWithChallenge(custom))}
                  >
                    Start Discovery on this challenge
                  </button>
                  <p>
                    <ExternalLink href={custom.url}>Open the target yourself</ExternalLink>
                  </p>
                </div>
              ) : null}
              <div className="fallback">
                <h4>If the window shows an error or sends nothing</h4>
                <p>
                  RuleZero cannot detect a missing page on another site. Create the challenge in LegacyMart’s editor,
                  copy its link and paste it here.
                </p>
                <p className="fallback-actions">
                  <ExternalLink href={`${targetOrigin}/editor`}>Open LegacyMart’s editor</ExternalLink>
                  <button type="button" className="button quiet" disabled={!hydrated} onClick={showPaste}>
                    Paste the link
                  </button>
                </p>
                <p className="muted">
                  The window also needs LegacyMart to allow this site: <code>{HANDOFF_PATH}</code> does not exist
                  otherwise.
                </p>
              </div>
            </>
          )}
        </article>
      </div>

      <section aria-labelledby="independent-heading" className="independent">
        <h3 id="independent-heading">Independently developed application</h3>
        <p className="muted">
          Built and hosted by other people. RuleZero is told how to operate each form and which inputs are legal, not how
          it prices anything. The list is fixed: RuleZero does not work with arbitrary websites.
        </p>
        <div className="entry-grid">
          {TARGET_CATALOG.map((listing) => (
            <article key={listing.id} className="entry" aria-labelledby={`target-${listing.id}`}>
              <h4 id={`target-${listing.id}`}>{listing.name}</h4>
              <p>
                <strong>{listing.businessDomain}.</strong> {listing.description}
              </p>
              <p className="muted">
                Independently developed by {listing.author}, {listing.license} licence.{' '}
                <ExternalLink href={listing.sourceUrl}>Source</ExternalLink>{' '}
                <ExternalLink href={listingUrl(listing)}>Open the application</ExternalLink>
              </p>
              <details>
                <summary>What this discovery covers</summary>
                <ul>
                  {listing.disclosures.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  <li>Source code in C#, TypeScript, Python and Java is generated from the inferred model.</li>
                </ul>
              </details>
              <button
                type="button"
                className="button"
                disabled={cannotStart}
                onClick={() =>
                  void go(() =>
                    launch.startWithChallenge({ url: listingUrl(listing), expiresAt: null, source: 'registered' }),
                  )
                }
              >
                Start Discovery on {listing.name}
              </button>
            </article>
          ))}
        </div>
      </section>

      {targetOrigin === null ? null : (
        <details
          className="advanced"
          open={advancedOpen}
          onToggle={(event) => {
            setAdvancedOpen(event.currentTarget.open);
          }}
        >
          <summary>Advanced: paste a challenge link</summary>
          <p>
            Only an unexpired challenge link of <code>{targetOrigin}</code> works: its compatible pricing form. RuleZero
            does not work with other websites.
          </p>
          <form onSubmit={submitPasted} noValidate>
            <label htmlFor="challenge-link">Challenge link</label>
            <input
              id="challenge-link"
              ref={pasteInput}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={600}
              value={pasted}
              aria-invalid={pasteError !== null}
              aria-describedby={pasteError === null ? 'paste-note' : 'paste-error paste-note'}
              onChange={(event) => {
                setPasted(event.target.value);
                setPasteError(null);
              }}
            />
            {pasteError === null ? null : (
              <p id="paste-error" className="field-error" role="alert">
                {pasteError}
              </p>
            )}
            <p id="paste-note" className="muted">
              The link stays in this page’s memory. It is not saved in your browser.
            </p>
            <button type="submit" className="button" disabled={cannotStart}>
              Start Discovery with this link
            </button>
          </form>
        </details>
      )}

      <RecentRuns />
    </section>
  );
}
