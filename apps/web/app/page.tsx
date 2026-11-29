import { connection } from 'next/server';
import { DOCUMENTED_LIMITS, REPOSITORY_URL } from '@/src/client/limits';
import { ExternalLink, Wordmark } from '@/src/client/ui/common';
import { LaunchPanel } from '@/src/client/ui/launch-panel';
import { publicTargetOrigin } from '@/src/server/config/public-origin';

const WORKFLOW = [
  ['Inspect', 'A fresh browser reads the visible form: its fields, choices and result area.'],
  ['Experiment', 'Agents choose inputs. The browser submits them and records each price shown.'],
  ['Infer', 'Agents write candidate pricing rules. Code scores each against every recorded price.'],
  ['Challenge', 'New inputs try to prove the best rules wrong. Real mismatches go back into the next round.'],
  ['Verify', 'The final rules are frozen, then compared with the real prices of inputs the agents never saw.'],
  ['Generate', 'Ordinary code translates the rules into C#, TypeScript, Python and Java. No AI call is made.'],
] as const;

const AGENTS = [
  ['Discovery', 'claude-haiku', 'Finds which form field is which pricing input.'],
  ['Experiment', 'claude-haiku', 'Chooses which inputs to try.'],
  ['Hypothesis', 'claude-sonnet-5-5', 'Proposes and revises the pricing rules.'],
  ['Adversarial', 'claude-sonnet-5-5', 'Picks inputs meant to prove the best rules wrong.'],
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
            For teams that need to understand or replace software whose pricing rules are undocumented. AI agents
            experiment with a running pricing form through its web page, write the rules they infer, try to break them,
            and test them on inputs they never saw. This prototype works with the two pricing forms below.
          </p>
          <p>
            <strong>Reverse-engineer software behavior. Reconstruct business logic. Generate portable source code.</strong>{' '}
            The finished rules can be downloaded as C#, TypeScript, Python or Java. The code reproduces what was
            inferred, not the application’s original source.
          </p>
          <ol className="try-steps" aria-label="How to try it">
            <li>
              <strong>Start</strong> one discovery below.
            </li>
            <li>
              <strong>Watch</strong> it work. It usually takes 1 to 2 minutes.
            </li>
            <li>
              <strong>Read your result</strong> at the top of the run page, then see the rules, get the code or try your
              own input.
            </li>
          </ol>
          <p className="muted">No login, installation or API key needed.</p>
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
            All four work on LegacyMart. Package Calculator uses three: its form fields are set up in advance, so no
            Discovery agent is needed.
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
            Agents only make choices. Ordinary code checks every choice, runs the browser, scores the rules, enforces the
            limits and tests the result. Before freezing LegacyMart rules, code may also try extra amounts to find where a
            rule starts, and correct values to fit what was observed. Anything it changes is labelled.
          </p>
        </section>

        <section aria-labelledby="evidence-heading">
          <h2 id="evidence-heading">Evidence, executable rules, independent verification</h2>
          <ul className="triplet">
            <li>
              <h3>Evidence</h3>
              <p>Every submission is recorded: the input, the price or error shown, and what it was for.</p>
            </li>
            <li>
              <h3>Executable rules</h3>
              <p>The result is a short set of rules you can read and export, labelled as inferred from behavior.</p>
            </li>
            <li>
              <h3>Independent verification</h3>
              <p>
                The rules are frozen before the test inputs are chosen. Agents never see those inputs, and every miss is
                shown.
              </p>
            </li>
          </ul>
        </section>

        <section aria-labelledby="scope-heading">
          <h2 id="scope-heading">What we can verify</h2>
          <div className="scope">
            <div>
              <h3>LegacyMart inputs</h3>
              <ul>
                <li>Cart amount: whole dollars from 1 to 500</li>
                <li>Membership: standard or gold</li>
                <li>Region: domestic or international</li>
                <li>Weekend order: yes or no</li>
              </ul>
              <p>Its rules are conditional discounts, an optional discount cap and fixed surcharges.</p>
              <h3>Package Calculator inputs</h3>
              <ul>
                <li>Weight: whole kilograms from 1 to 50</li>
                <li>Destination: Lagos, Ibadan or Abeokuta</li>
                <li>Express delivery: yes or no</li>
              </ul>
              <p>Its rules are fixed or per-kilogram charges and percentage adjustments.</p>
            </div>
            <div>
              <h3>Limits</h3>
              <ul>
                <li>Per run: {DOCUMENTED_LIMITS.modelCalls} model calls and 40,000 reported tokens</li>
                <li>
                  {DOCUMENTED_LIMITS.targetAttempts} target submissions, {DOCUMENTED_LIMITS.holdoutAttempts} of them kept
                  for verification
                </li>
                <li>
                  {DOCUMENTED_LIMITS.refinementRounds} rounds and {DOCUMENTED_LIMITS.durationMs / 1_000} seconds
                </li>
                <li>{DOCUMENTED_LIMITS.manualComparisons} manual comparisons after a run</li>
                <li>One run at a time across all visitors</li>
                <li>2 new runs an hour per browser session, and 6 runs a day per network</li>
              </ul>
            </div>
            <div>
              <h3>What it does not establish</h3>
              <p>
                Matching sampled inputs does not prove that the rules equal the application. RuleZero does not read
                source code, recover any kind of logic, work with other websites or use an application’s API.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="data-heading">
          <h2 id="data-heading">Your data</h2>
          <ul>
            <li>Use made-up values only. Do not enter real or customer data.</li>
            <li>An anonymous session cookie, which scripts cannot read, links you to your runs for 24 hours.</li>
            <li>
              Hidden settings stay on LegacyMart. Challenge links are not saved in your browser, and run records show them
              redacted.
            </li>
            <li>Run records expire after about 24 hours. Cost and budget figures are not published.</li>
          </ul>
        </section>
      </main>

      <footer className="site-footer">
        <p>RuleZero · SSI Agent-A-Thon prototype · made-up data only</p>
        <p>
          <ExternalLink href={REPOSITORY_URL}>Source repository on GitHub</ExternalLink>
        </p>
      </footer>
    </>
  );
}
