import { connection } from 'next/server';
import { DOCUMENTED_LIMITS, REPOSITORY_URL } from '@/src/client/limits';
import { ExternalLink, Wordmark } from '@/src/client/ui/common';
import { LaunchPanel } from '@/src/client/ui/launch-panel';
import { publicTargetOrigin } from '@/src/server/config/public-origin';

const WORKFLOW = [
  ['Inspect', 'A fresh browser reads the visible form: labels, types, choices and the result area.'],
  ['Experiment', 'Chosen inputs are submitted through that form and the shown prices are recorded.'],
  ['Infer', 'Candidate rules are written in a constrained rule language and scored against the evidence.'],
  ['Challenge', 'New inputs try to make the strongest candidate wrong. Real mismatches go back into inference.'],
  ['Verify', 'The frozen model is compared with the target on unseen inputs the agents never saw.'],
  ['Generate', 'Ordinary code translates the model into C#, TypeScript, Python and Java. No AI call is made.'],
] as const;

const AGENTS = [
  ['Discovery', 'claude-haiku', 'Maps the visible controls to the four pricing inputs.'],
  ['Experiment', 'claude-haiku', 'Selects batches of inputs to observe.'],
  ['Hypothesis', 'claude-sonnet-5-5', 'Proposes and revises executable rule models.'],
  ['Adversarial', 'claude-sonnet-5-5', 'Chooses probes meant to falsify the strongest model.'],
] as const;

export default async function HomePage() {
  // Rendered for each request, so that the target origin is never fixed at build time.
  await connection();
  const targetOrigin = publicTargetOrigin(process.env);
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <Wordmark />
        <nav aria-label="Page">
          <a href="#how-it-works">How it works</a>
        </nav>
      </header>

      <main id="main" className="landing">
        <section className="hero" aria-labelledby="hero-heading">
          <p className="eyebrow">RuleZero · Autonomous Software Behavioral Intelligence</p>
          <h1 id="hero-heading">Discover what software actually does.</h1>
          <p className="tagline">No source code. No documentation. Just working software.</p>
          <p>
            RuleZero experiments with an authorized running pricing form, writes the behavior it observes as executable
            rules, tries to break them, and measures them against inputs it held back. The MVP reconstructs the pricing
            behavior of compatible, authorized web forms in a constrained rule language.
          </p>
          <p>
            <strong>Reverse-engineer software behavior. Reconstruct business logic. Generate portable source code.</strong>{' '}
            A finished run’s inferred rules can be downloaded as C#, TypeScript, Python or Java. The code reproduces the
            inferred model, not the original application’s source.
          </p>
          <p className="muted">No login, no installation and no API key of your own.</p>
        </section>

        <LaunchPanel targetOrigin={targetOrigin} />

        <section id="how-it-works" aria-labelledby="how-heading">
          <h2 id="how-heading">How it works</h2>
          <ol className="workflow">
            {WORKFLOW.map(([name, text], index) => (
              <li key={name}>
                <span className="workflow-step">{index + 1}</span>
                <h3>{name}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <h3>Four agents, each with one job</h3>
          <p className="muted">
            All four work on LegacyMart. The independently developed application uses three: its form controls come from a
            fixed list, so no Discovery agent is called.
          </p>
          <dl className="agents">
            {AGENTS.map(([role, alias, text]) => (
              <div key={role}>
                <dt>
                  {role} <code>{alias}</code>
                </dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            Agents choose actions. Ordinary code validates them, runs the browser, scores the rules, enforces limits and
            verifies the result.
          </p>
        </section>

        <section aria-labelledby="evidence-heading">
          <h2 id="evidence-heading">Evidence, executable rules, independent verification</h2>
          <ul className="triplet">
            <li>
              <h3>Evidence</h3>
              <p>Every submission is recorded with its input, shown price or error, and phase.</p>
            </li>
            <li>
              <h3>Executable rules</h3>
              <p>The result is a small rule model you can read and export, marked as inferred from behavior.</p>
            </li>
            <li>
              <h3>Independent verification</h3>
              <p>
                The model is frozen before unseen inputs are chosen. Those inputs are never training data, and every
                difference is reported.
              </p>
            </li>
          </ul>
        </section>

        <section aria-labelledby="scope-heading">
          <h2 id="scope-heading">What we can verify</h2>
          <div className="scope">
            <div>
              <h3>Input domain</h3>
              <ul>
                <li>Cart amount: whole dollars from 1 to 500</li>
                <li>Membership: standard or gold</li>
                <li>Region: domestic or international</li>
                <li>Weekend order: yes or no</li>
              </ul>
              <p>Rules are conditional discounts with an optional cap, and fixed surcharges.</p>
            </div>
            <div>
              <h3>Documented limits per run</h3>
              <ul>
                <li>{DOCUMENTED_LIMITS.modelCalls} model calls and 40,000 reported tokens</li>
                <li>
                  {DOCUMENTED_LIMITS.targetAttempts} target submissions, {DOCUMENTED_LIMITS.holdoutAttempts} of them kept
                  for verification
                </li>
                <li>
                  {DOCUMENTED_LIMITS.refinementRounds} rounds and {DOCUMENTED_LIMITS.durationMs / 1_000} seconds
                </li>
                <li>{DOCUMENTED_LIMITS.manualComparisons} manual comparisons after a run</li>
                <li>One execution at a time for everyone</li>
              </ul>
            </div>
            <div>
              <h3>What it does not establish</h3>
              <p>
                Agreement on sampled inputs does not prove that a model equals the target. RuleZero has no source code
                access, does not recover arbitrary logic, does not work with arbitrary websites and has no API mode.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="data-heading">
          <h2 id="data-heading">Your data</h2>
          <ul>
            <li>Use only the made-up data of the synthetic target. Do not enter real or customer data.</li>
            <li>An anonymous session cookie that scripts cannot read links you to your runs for 24 hours.</li>
            <li>
              Hidden settings stay on LegacyMart. A challenge link is not kept in your browser’s storage, and run records
              show it redacted.
            </li>
            <li>Run evidence expires. Cost and budget figures are not published.</li>
          </ul>
        </section>
      </main>

      <footer className="site-footer">
        <p>RuleZero · SSI Agent-A-Thon prototype · synthetic data only</p>
        <p>
          <ExternalLink href={REPOSITORY_URL}>Source repository on GitHub</ExternalLink>
        </p>
      </footer>
    </>
  );
}
