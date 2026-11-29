// The whole blind journey through the UI on local test doubles: paste, create, execute once, watch,
// inspect the evidence and rules, verify, compare and export.
import { readFile } from 'node:fs/promises';
import {
  expect,
  metric,
  openLanding,
  openTab,
  pasteAndStart,
  persisted,
  test,
  waitForOutcome,
  gated,
} from './fixtures';

test('a blind run is discovered, shown, compared and exported through the UI', async ({ page, app, reset }) => {
  const held = gated('hypothesis');
  const harness = reset({ scripts: held.scripts });
  const consoleLines: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => consoleLines.push(message.text()));
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const { url, token } = await app.challenge();

  await openLanding(page, app);
  // Opening the page starts nothing and asks only for the status.
  expect(app.requests().map((entry) => `${entry.method} ${entry.path}`)).toEqual(['GET /api/health']);
  await pasteAndStart(page, url);
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/);
  const runUrl = page.url();

  // Active: held at the first inference.
  await expect(page.locator('.rail li[data-state="active"]')).toContainText('Infer');
  await expect(metric(page, 'Model calls')).toHaveText('2');
  await expect(metric(page, 'Training observations')).toHaveText('8');
  await expect(metric(page, 'Exact-match accuracy')).toHaveText('Not measured');
  await expect(metric(page, 'Cost')).toHaveText('Not published');
  await expect(page.getByText('/challenge/[redacted]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Documented limits' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download evidence (JSON)' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Open this run’s target' })).toBeVisible();
  const trace = page.getByRole('region', { name: 'Execution trace' });
  await expect(trace).toContainText('Discovery agent');
  await expect(trace).toContainText('claude-haiku');

  // Compare is not offered before the run has finished.
  await openTab(page, 'Compare');
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeDisabled();
  await openTab(page, 'Overview');

  held.release();
  await waitForOutcome(page, 'Complete');

  // Executed exactly once, whatever happened in between.
  expect(app.mutations()).toEqual(['POST /api/runs', 'POST /api/runs/:id/execute']);
  await expect(metric(page, 'Counterexamples')).toHaveText('2');
  await expect(metric(page, 'Adversarial probes')).toHaveText('4');
  await expect(metric(page, 'Exact-match accuracy')).toHaveText('100%');
  await expect(page.locator('[data-metric="Exact-match accuracy"]')).toContainText('30 of 30 sampled');
  await expect(page.locator('.rail li').filter({ hasText: 'Challenge' })).toContainText('entered 2 times');
  await expect(page.getByRole('heading', { name: 'Effective limits of this run' })).toBeVisible();
  await expect(page.locator('[data-verdict]')).toHaveAttribute('data-verdict', 'agreed-on-sample');
  await expect(page.getByText('Sampled agreement does not prove')).toBeVisible();

  // Timeline: roles, aliases, counterexamples, freeze and ending.
  await expect(trace).toContainText('Adversarial agent');
  await expect(trace).toContainText('claude-sonnet-5-5');
  await expect(trace).toContainText('Counterexample to Model A');
  await expect(trace).toContainText('Model frozen');
  await expect(trace).toContainText('Independent verification submissions');
  await expect(trace).toContainText('Run ended: Complete');

  // Evidence: filters, pagination, separation and row detail.
  await openTab(page, 'Evidence');
  await expect(page.getByText('The API does not publish the discovered field names')).toBeVisible();
  const training = page.getByRole('region', { name: 'Training evidence table' });
  const independent = page.getByRole('region', { name: 'Independent evidence table' });
  await expect(independent.locator('tbody tr')).toHaveCount(20);
  await expect(page.getByRole('columnheader', { name: 'Purpose' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).last().click();
  await expect(independent.locator('tbody tr')).toHaveCount(10);
  await page.getByRole('radio', { name: /^Counterexample/ }).check();
  await expect(training.locator('tbody tr')).toHaveCount(2);
  await expect(independent).toHaveCount(0);
  await page.getByRole('radio', { name: /^Adversarial/ }).check();
  await expect(training.locator('tbody tr')).toHaveCount(4);
  await page.getByRole('radio', { name: /^Holdout/ }).check();
  await expect(training).toHaveCount(0);
  await expect(independent.locator('tbody tr[data-phase="HOLDOUT"]')).toHaveCount(20);
  await page.getByRole('radio', { name: /^Failed/ }).check();
  await expect(page.getByText('No records match')).toHaveCount(2);
  await page.getByRole('radio', { name: /^Training/ }).check();
  await training.getByRole('button', { name: 'Amount' }).click();
  await expect(training.locator('tbody tr').first()).toContainText('$50.00');
  await training.getByRole('button', { name: /^Details of evidence/ }).first().click();
  const detail = page.getByRole('dialog', { name: 'Evidence record' });
  await expect(detail).toContainText('Observed price');
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // Models: readable rules beside their JSON, the frozen hash and the recorded revision.
  await openTab(page, 'Models');
  const frozen = page.getByRole('region', { name: 'Rule model JSON of the frozen model' });
  await expect(page.getByText('When membership is gold: discount 10%.').first()).toBeVisible();
  await expect(page.getByText('When region is international: add $5.00 after discounts.').first()).toBeVisible();
  await expect(page.locator('pre[aria-label="Rule model JSON of the frozen model"]')).toContainText('"discountBps": 1000');
  await expect(frozen).toHaveCount(0);
  await expect(page.getByText('Inferred from behavior, not observed code').first()).toBeVisible();
  const revisions = page.getByRole('region', { name: 'Revision table' });
  await expect(revisions.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByText('Revised (recorded)').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Counterexamples to Model A' })).toBeVisible();
  await expect(page.getByText('Limitations stated by the agent (unverified)').first()).toBeVisible();

  // The result box states the score and what to do next, above every view.
  const resultBox = page.getByRole('region', { name: 'Your result' });
  await expect(resultBox).toContainText('30 of 30 unseen inputs matched exactly');
  await expect(resultBox.getByRole('button', { name: 'Get the code' })).toBeVisible();

  // Verification: frozen identity, numerator and denominator, sampling.
  await openTab(page, 'Verification');
  await expect(page.getByText('30 of 30 valid comparisons', { exact: false })).toBeVisible();
  await expect(page.getByText('frozen under this fingerprint (SHA-256) before any test input was chosen')).toBeVisible();
  await expect(page.getByText('Sampling seed (chosen after the freeze)')).toBeVisible();
  await expect(page.getByText('No difference was recorded among the valid comparisons.')).toBeVisible();

  // One manual comparison, through the real target in a fresh browser.
  await openTab(page, 'Compare');
  await expect(page.getByTestId('quota')).toContainText('5');
  const calls = harness.requests.length;
  await page.getByLabel('Cart amount (whole USD, 1 to 500)').fill('0');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByText('Enter a whole number of dollars from 1 to 500.')).toBeVisible();
  expect(app.mutations().filter((line) => line.endsWith('/compare'))).toHaveLength(0);
  await page.getByLabel('Cart amount (whole USD, 1 to 500)').fill('237');
  await page.getByLabel('Membership').selectOption('gold');
  await page.getByLabel('Region').selectOption('international');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const result = page.getByRole('region', { name: 'Latest comparison' });
  await expect(result).toContainText('Exact match', { timeout: 60_000 });
  await expect(result).toContainText('$218.30');
  await expect(result).toContainText('$0.00');
  await expect(page.getByTestId('quota')).toContainText('4');
  expect(harness.requests).toHaveLength(calls);
  await openTab(page, 'Verification');
  await expect(page.getByText('30 of 30 valid comparisons', { exact: false })).toBeVisible();

  // Export: the server's file under the server's name.
  await openTab(page, 'Overview');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download evidence (JSON)' }).click();
  const file = await download;
  const runId = runUrl.split('/').at(-1) ?? '';
  expect(file.suggestedFilename()).toBe(`rulezero-run-${runId}.json`);
  const exported = JSON.parse(await readFile(await file.path(), 'utf8')) as Record<string, unknown>;
  expect(exported).toMatchObject({ exportVersion: 1, manualComparisons: [{ match: true }] });
  expect(JSON.stringify(exported)).not.toContain(token);
  await file.delete();

  // The link is nowhere the browser keeps things, nor in anything it printed.
  const kept = await persisted(page);
  expect(kept).not.toContain(token);
  expect(kept).not.toContain('/challenge/');
  expect(consoleLines.join('\n')).not.toContain(token);
  expect(pageErrors).toEqual([]);
  const withLink = app.requests().filter((entry) => entry.body.includes(token));
  expect(withLink.map((entry) => `${entry.method} ${entry.path}`)).toEqual(['POST /api/runs']);
  expect(app.requests().some((entry) => entry.path.includes(token))).toBe(false);

  // After a reload: the same run is read again, nothing is executed again, and no link is invented.
  const before = app.mutations().length;
  await page.reload();
  await waitForOutcome(page, 'Complete');
  await expect(page.getByRole('link', { name: 'Open this run’s target' })).toHaveCount(0);
  await expect(page.getByText('The challenge link is not stored')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Execution trace' })).toContainText('Run ended: Complete');
  expect(app.mutations()).toHaveLength(before);
});
