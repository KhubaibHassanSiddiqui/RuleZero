'use client';

// The run workspace. The backend snapshot is the authority on the run: this component keeps no state
// of its own about what the run is doing.
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { needsSession, type ApiFailure } from '../../api/client';
import { explainFailure } from '../../api/errors';
import { formatTime, shortId } from '../../format';
import { describeNote } from '../../run/notes';
import { isTerminal, STATUS_LABELS, STATUS_TONES } from '../../run/status';
import {
  adversarialObservationIds,
  buildRail,
  buildTimeline,
  candidatesOf,
  counterexamplesOf,
  eventsOfType,
  evidenceRows,
  verificationOf,
} from '../../run/view-model';
import { Chip, CopyButton, Notice, Problem, Wordmark } from '../common';
import { useComparisons, useHealth, useHydrated, useLaunch, useLayout, useReport, useRunFeed } from '../hooks';
import { api, launch, memory } from '../runtime';
import { Compare } from './compare';
import { Dialog } from './dialog';
import { Elapsed } from './elapsed';
import { Evidence } from './evidence';
import { GeneratedCode } from './generated-code';
import { Metrics } from './metrics';
import { Models } from './models';
import { Overview, type TabId } from './overview';
import { ResultSummary } from './result-summary';
import { RunNotes } from './run-notes';
import { StageRail } from './stage-rail';
import { Timeline } from './timeline';
import { Verification } from './verification';

const TABS: readonly (readonly [TabId, string])[] = [
  ['overview', 'Overview'],
  ['evidence', 'Evidence'],
  ['models', 'Models'],
  ['verification', 'Verification'],
  ['code', 'Generated code'],
  ['compare', 'Compare'],
];

function Tabs({
  tabs,
  selected,
  vertical,
  onSelect,
}: Readonly<{
  tabs: readonly (readonly [TabId, string])[];
  selected: TabId;
  vertical: boolean;
  onSelect: (tab: TabId) => void;
}>) {
  const buttons = useRef(new Map<TabId, HTMLButtonElement>());
  const keys = vertical ? { next: 'ArrowDown', previous: 'ArrowUp' } : { next: 'ArrowRight', previous: 'ArrowLeft' };
  const move = (event: KeyboardEvent, index: number) => {
    const target =
      event.key === keys.next
        ? (index + 1) % tabs.length
        : event.key === keys.previous
          ? (index - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : null;
    const found = target === null ? undefined : tabs[target];
    if (!found) return;
    event.preventDefault();
    onSelect(found[0]);
    buttons.current.get(found[0])?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label="Run views" aria-orientation={vertical ? 'vertical' : 'horizontal'}>
      {tabs.map(([id, label], index) => (
        <button
          key={id}
          ref={(element) => {
            if (element) buttons.current.set(id, element);
            else buttons.current.delete(id);
          }}
          type="button"
          role="tab"
          id={`tab-${id}`}
          aria-selected={selected === id}
          aria-controls={`panel-${id}`}
          tabIndex={selected === id ? 0 : -1}
          onClick={() => {
            onSelect(id);
          }}
          onKeyDown={(event) => {
            move(event, index);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

type CancelState =
  | { readonly state: 'idle' | 'confirming' | 'sending' | 'requested' }
  | { readonly state: 'failed'; readonly failure: ApiFailure };

export function Shell({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <Link href="/" className="home-link" aria-label="RuleZero home">
          <Wordmark />
        </Link>
        <nav aria-label="Page">
          <Link href="/">Start a new challenge</Link>
        </nav>
      </header>
      <main id="main" className="run-page">
        {children}
      </main>
    </>
  );
}

export function NotAvailable() {
  return (
    <Shell>
      <section className="unavailable" aria-labelledby="unavailable-heading">
        <h1 id="unavailable-heading">Run not available</h1>
        <p>
          This run is not available in this browser session. It may not exist, it may have expired, or it may not belong
          to this session. These cases cannot be told apart.
        </p>
        <p>
          <Link className="button primary" href="/">
            Start a new challenge
          </Link>
        </p>
      </section>
    </Shell>
  );
}

function RunView({ runId }: Readonly<{ runId: string }>) {
  const { feed, refresh } = useRunFeed(runId);
  const { snapshot, events, connection } = feed;
  const finished = snapshot !== null && isTerminal(snapshot.status);
  const { report: reportState, retry } = useReport(runId, finished && connection === 'done');
  const report = reportState.state === 'ready' ? reportState.file.document : null;
  const made = useComparisons(runId);
  const handle = useLaunch().runs[runId] ?? null;
  const { health, recheck, check, observe } = useHealth();
  const layout = useLayout();
  const [tab, setTab] = useState<TabId>('overview');
  const [activityOpen, setActivityOpen] = useState(true);
  const [cancel, setCancel] = useState<CancelState>({ state: 'idle' });
  const [starting, setStarting] = useState(false);

  const exists = snapshot !== null;
  useEffect(() => {
    if (exists) memory.rememberRun(runId);
  }, [exists, runId]);
  useEffect(() => {
    if (connection === 'unavailable') memory.forgetRun(runId);
  }, [connection, runId]);

  const derived = useMemo(
    () => ({
      timeline: buildTimeline(events),
      candidates: candidatesOf(events, report),
      counterexamples: counterexamplesOf(events, report),
      rows: evidenceRows(events, report, made),
      probes: adversarialObservationIds(events).size,
      discovery:
        eventsOfType(events, 'agent_decision').find((event) => event.payload.role === 'discovery')?.payload.summary ??
        null,
    }),
    [events, report, made],
  );
  const rail = useMemo(() => buildRail(snapshot, events), [snapshot, events]);
  const warnings = useMemo(() => eventsOfType(events, 'warning'), [events]);

  const narrow = layout === 'narrow';
  const tabs = narrow ? [...TABS, ['activity', 'Activity'] as const] : TABS;
  const selected: TabId = tab === 'activity' && !narrow ? 'overview' : tab;
  const select = (next: TabId) => {
    setTab(next);
  };
  /** From the result box: show the view and move to it. */
  const open = (next: TabId) => {
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  if (connection === 'unavailable') return <NotAvailable />;

  const summary = verificationOf(snapshot, report);
  const execute = handle?.execute ?? null;
  const queued = snapshot?.status === 'QUEUED';
  const cancelRequested = !finished && (snapshot?.cancelRequested === true || cancel.state === 'requested');
  const mayExecute = queued && execute?.state !== 'sending' && !cancelRequested;

  const executeNow = async () => {
    setStarting(true);
    try {
      if ((await check()) !== 'available') return;
      const session = await api.session();
      if (!session.ok) {
        observe('unavailable');
        return;
      }
      await launch.executeQueued(runId);
    } finally {
      setStarting(false);
    }
  };

  const sendCancel = async () => {
    setCancel({ state: 'sending' });
    let result = await api.cancel(runId);
    if (!result.ok && needsSession(result.failure) && (await api.session()).ok) result = await api.cancel(runId);
    setCancel(result.ok ? { state: 'requested' } : { state: 'failed', failure: result.failure });
    refresh();
  };

  const timeline = (
    <Timeline
      entries={derived.timeline}
      candidates={derived.candidates}
      finished={finished}
      loading={connection === 'loading'}
    />
  );

  const panel = (id: TabId, content: () => ReactNode) => (
    <div
      key={id}
      id={`panel-${id}`}
      role="tabpanel"
      aria-labelledby={`tab-${id}`}
      hidden={selected !== id}
      tabIndex={0}
      className="panel"
    >
      {selected === id ? content() : null}
    </div>
  );

  return (
    <Shell>
      <div className="topbar">
        <div className="topbar-main">
          <h1>
            Run <span className="mono">{shortId(runId)}</span>
          </h1>
          {snapshot ? (
            <Chip tone={STATUS_TONES[snapshot.status]}>{STATUS_LABELS[snapshot.status]}</Chip>
          ) : (
            <Chip>Loading</Chip>
          )}
          {snapshot ? <Chip icon="info">Through the web page ({snapshot.mode.toUpperCase()})</Chip> : null}
          <span className="elapsed">
            Elapsed{' '}
            <span className="mono">
              <Elapsed snapshot={snapshot} events={events} unknown="—" />
            </span>
          </span>
        </div>
        <dl className="topbar-facts">
          <div>
            <dt>Application tested</dt>
            <dd className="mono wrap">{snapshot?.targetUrl ?? '—'}</dd>
          </div>
          <div>
            <dt>Run ID</dt>
            <dd>
              <span className="mono wrap">{runId}</span> <CopyButton text={runId} label="Copy run ID" />
            </dd>
          </div>
        </dl>
        {!finished ? (
          <button
            type="button"
            className="button danger"
            disabled={cancelRequested || cancel.state === 'sending'}
            onClick={() => {
              setCancel({ state: 'confirming' });
            }}
          >
            Cancel run
          </button>
        ) : null}
      </div>

      <p className="visually-hidden" aria-live="polite">
        {snapshot ? `Run status: ${STATUS_LABELS[snapshot.status]}` : ''}
      </p>

      {cancel.state === 'confirming' ? (
        <Dialog
          title="Cancel this run?"
          onClose={() => {
            setCancel({ state: 'idle' });
          }}
        >
          <p>
            The run stops at its next step. Evidence already recorded is kept, and anything already used is not given
            back. This cannot be undone.
          </p>
          <div className="buttons">
            <button type="button" className="button danger" onClick={() => void sendCancel()}>
              Yes, cancel the run
            </button>
            <button
              type="button"
              className="button"
              data-initial-focus
              onClick={() => {
                setCancel({ state: 'idle' });
              }}
            >
              Keep it running
            </button>
          </div>
        </Dialog>
      ) : null}

      <div className="banners">
        {connection === 'reconnecting' && feed.failure ? (
          <Notice tone="warning" title="Reconnecting" role="status">
            <p>
              {explainFailure(feed.failure, 'read').detail} What is shown is the last data read
              {feed.updatedAt ? `, at ${formatTime(new Date(feed.updatedAt).toISOString())} UTC` : ''}. Only reads are
              repeated: nothing is started again.
            </p>
            <button type="button" className="button quiet" onClick={refresh}>
              Read again now
            </button>
          </Notice>
        ) : null}
        {connection === 'limited' ? (
          <Notice tone="warning" title="Reading too often" role="status">
            <p>
              The server limited reads, so updates are slower for a while. Several open tabs share one limit.{' '}
              <code>RATE_LIMIT</code>
            </p>
          </Notice>
        ) : null}
        {cancelRequested ? (
          <Notice tone="warning" title="Cancel requested" role="status">
            <p>Waiting for the run to stop. The outcome shown will be the one the server records.</p>
          </Notice>
        ) : null}
        {cancel.state === 'failed' && !finished ? <Problem explanation={explainFailure(cancel.failure, 'cancel')} /> : null}
        {execute?.state === 'lost' && !finished ? (
          <Notice tone="warning" title="The connection to the execution broke: reconnecting" role="status">
            <p>
              The run may still be executing. Its state is being read, and nothing is started again. If its execution
              stopped, it ends as interrupted after its lease expires, which can take up to 6 minutes.
            </p>
          </Notice>
        ) : null}
        {execute?.state === 'sending' && !finished ? (
          <p className="muted">
            This tab holds the execution request open. You can move between views. Closing or reloading does not cancel
            the run, but may interrupt it.
          </p>
        ) : null}
        {execute?.state === 'refused' && queued ? <Problem explanation={explainFailure(execute.failure, 'execute')} tone="warning" /> : null}
        {mayExecute ? (
          <div className="queued">
            <Notice tone="info" title="This run is queued and has not started">
              <p>
                Executing it starts the real run once. A run that is never executed expires 15 minutes after creation.
              </p>
              {health === 'paused' || health === 'unavailable' ? (
                <p>
                  <strong>Live discovery is temporarily unavailable</strong>, so it cannot be executed now.{' '}
                  <button type="button" className="link-button" onClick={() => void recheck()}>
                    Check again
                  </button>
                </p>
              ) : null}
              <button
                type="button"
                className="button primary"
                disabled={health !== 'available' || starting}
                onClick={() => void executeNow()}
              >
                Execute run
              </button>
            </Notice>
          </div>
        ) : null}
        {reportState.state === 'error' ? (
          <Problem explanation={explainFailure(reportState.failure, 'export')} tone="warning">
            <p>Details that come only from the export are missing until it can be read.</p>
            <button type="button" className="button quiet" onClick={retry}>
              Read the export again
            </button>
          </Problem>
        ) : null}
      </div>

      {snapshot ? (
        <>
          <ResultSummary snapshot={snapshot} summary={summary} onOpen={open} />
          {finished ? <RunNotes notes={warnings.map((event) => describeNote(event.payload))} /> : null}
          <StageRail stages={rail} snapshot={snapshot} />
          <Metrics
            snapshot={snapshot}
            report={report}
            events={events}
            adversarialProbes={derived.probes}
            eventsKnown={
              feed.eventsComplete ? 'yes' : connection === 'reconnecting' || connection === 'limited' ? 'failed' : 'loading'
            }
          />
          <div className="workspace" data-layout={layout} data-activity={activityOpen ? 'open' : 'closed'}>
            <Tabs tabs={tabs} selected={selected} vertical={layout === 'wide'} onSelect={select} />
            <div className="content" aria-busy={connection === 'loading' || reportState.state === 'loading'}>
              {panel('overview', () => (
                <Overview
                  snapshot={snapshot}
                  report={report}
                  summary={summary}
                  candidates={derived.candidates}
                  rows={derived.rows}
                  counterexamples={derived.counterexamples}
                  openTarget={handle?.challenge?.url ?? null}
                  expiresAt={handle?.challenge?.expiresAt ?? null}
                  onSelect={select}
                />
              ))}
              {panel('evidence', () => (
                <Evidence
                  rows={derived.rows}
                  candidates={derived.candidates}
                  exported={report !== null}
                  discoverySummary={derived.discovery}
                />
              ))}
              {panel('models', () => (
                <Models snapshot={snapshot} report={report} candidates={derived.candidates} rows={derived.rows} />
              ))}
              {panel('verification', () => (
                <Verification snapshot={snapshot} report={report} summary={summary} />
              ))}
              {panel('code', () => (
                <GeneratedCode
                  snapshot={snapshot}
                  report={report}
                  reportState={reportState.state}
                  summary={summary}
                  candidates={derived.candidates}
                />
              ))}
              {panel('compare', () => (
                <Compare snapshot={snapshot} report={report} onCompared={refresh} />
              ))}
              {narrow ? panel('activity', () => timeline) : null}
            </div>
            {narrow ? null : (
              <aside className="activity" aria-label="Agent activity">
                {layout === 'medium' ? (
                  <button
                    type="button"
                    className="button quiet activity-toggle"
                    aria-expanded={activityOpen}
                    onClick={() => {
                      setActivityOpen((open) => !open);
                    }}
                  >
                    {activityOpen ? 'Hide activity' : 'Show activity'}
                  </button>
                ) : null}
                {layout === 'wide' || activityOpen ? timeline : null}
              </aside>
            )}
          </div>
        </>
      ) : (
        <div className="loading" aria-busy="true">
          <p role="status">Reading the run…</p>
        </div>
      )}
    </Shell>
  );
}

export function Workspace({ runId }: Readonly<{ runId: string }>) {
  // The workspace depends on the browser's session and screen, so it is drawn only there.
  const hydrated = useHydrated();
  if (!hydrated) {
    return (
      <Shell>
        <p role="status">Reading the run…</p>
      </Shell>
    );
  }
  return <RunView key={runId} runId={runId} />;
}
