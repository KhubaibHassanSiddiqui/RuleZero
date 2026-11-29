// The first thing on a finished run: what came out, how far to trust it and what to do next. While a
// run is going, it says where the result will appear.
import Link from 'next/link';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import type { VerificationSummary } from '../../../shared/contract/verification-summary';
import { formatShare } from '../../format';
import { isActive, isTerminal, STATUS_LABELS } from '../../run/status';
import { verdictOf, type VerdictKind } from '../../run/view-model';
import type { TabId } from './overview';
import { verdictText } from './verification';

/** What the score means for the person reading it, in this box’s own words. */
const MEANING: Readonly<Record<VerdictKind, string>> = {
  'not-started': 'Nothing was tested on unseen inputs.',
  'in-progress': 'Testing is not finished, so this is not a result yet.',
  none: 'Nothing here shows how well any rules match, because no unseen input was tested.',
  'no-valid': 'No test input got a price from the application, so accuracy is unknown rather than zero.',
  insufficient: 'Too few test inputs got a price to support a result.',
  'low-match': 'Too many test prices differ, so do not rely on these rules.',
  'incomplete-agreement': 'Most tested prices agree, but the run did not finish all of its work.',
  'agreed-on-sample': 'The tested prices agree well. This is evidence about those inputs, not proof for every input.',
};

export function resultHeadline(summary: VerificationSummary | null): string {
  if (!summary || summary.accuracy === null) return 'No verified score for this run';
  return `${summary.passed} of ${summary.valid} unseen inputs matched exactly (${formatShare(summary.passed, summary.valid)})`;
}

export function ResultSummary({
  snapshot,
  summary,
  onOpen,
}: Readonly<{ snapshot: RunSnapshot; summary: VerificationSummary | null; onOpen: (tab: TabId) => void }>) {
  if (isActive(snapshot.status)) {
    return (
      <section className="result-summary tone-info" aria-labelledby="your-result-heading">
        <h2 id="your-result-heading">Discovery is running</h2>
        <p>
          A run usually takes 1 to 2 minutes and stops after 3. Your result will appear here, at the top of this page.
          Keep this tab open. You can follow each step under Agent activity.
        </p>
      </section>
    );
  }
  if (!isTerminal(snapshot.status)) return null;
  const kind = verdictOf(snapshot.status, summary);
  const { tone } = verdictText(kind, summary);
  const frozen = snapshot.frozenModel !== null;
  /** Whether any unseen input was actually compared: a cancel or a deadline can leave none. */
  const tested = (summary?.valid ?? 0) > 0;
  const open = (tab: TabId, label: string, primary = false) => (
    <button
      type="button"
      className={primary ? 'button primary' : 'button'}
      onClick={() => {
        onOpen(tab);
      }}
    >
      {label}
    </button>
  );
  return (
    <section className={`result-summary tone-${tone}`} aria-labelledby="your-result-heading">
      <h2 id="your-result-heading">Your result</h2>
      <p className="result-score">{resultHeadline(summary)}</p>
      <p>
        Run status: <strong>{STATUS_LABELS[snapshot.status]}</strong>. {MEANING[kind]}
      </p>
      <h3>What to do next</h3>
      {frozen ? (
        <>
          <ol>
            <li>Read the discovered pricing rules.</li>
            <li>
              {tested
                ? 'See how they were tested on inputs the agents never saw.'
                : 'No unseen input was tested, so treat these rules as unverified.'}
            </li>
            <li>Copy or download them as C#, TypeScript, Python or Java.</li>
            <li>
              {snapshot.manualRemaining > 0
                ? 'Try your own input and compare the real price with the rules’ prediction.'
                : 'All manual comparisons for this run have been used.'}
            </li>
          </ol>
          <div className="buttons">
            {open('models', 'See the rules', true)}
            {tested ? open('verification', 'See the test results') : null}
            {open('code', 'Get the code')}
            {snapshot.manualRemaining > 0 ? open('compare', 'Try your own input') : null}
          </div>
        </>
      ) : (
        <>
          <p>
            No final rules were frozen, so there is no score. What was observed is still recorded: read the evidence, or
            start a new run.
          </p>
          <div className="buttons">
            {open('evidence', 'See the evidence', true)}
            {open('models', 'See any candidate rules')}
          </div>
        </>
      )}
      <p className="muted">
        To keep a copy of everything, use Download evidence on the Overview tab. This run can be reopened from this
        browser for about 24 hours. <Link href="/">Start another discovery</Link>.
      </p>
    </section>
  );
}
