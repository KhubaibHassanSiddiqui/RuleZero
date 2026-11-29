// The registered application through the UI, with a stand-in form: no test contacts the real one.
// The stand-in's prices are invented and say nothing about it.
import { randomUUID } from 'node:crypto';
import type { QuoteBrowser } from '../../apps/web/src/server/application/quote-run';
import type { ObservationPhase } from '../../apps/web/src/server/domain/experiment/observation';
import type { QuoteInput } from '../../apps/web/src/shared/contract/quote-model';
import { falsifyAndRevise } from '../../apps/web/tests/fakes/scripted-agents';
import { quoteBatch, quoteProposal } from '../../apps/web/tests/fakes/quote-harness';
import { auditPage } from './audit';
import { expect, openLanding, openTab, test, waitForOutcome } from './fixtures';

const invented = (input: QuoteInput) => 100 + 3 * Number(input['weight']);
const standIn = () => (_entry: unknown, _hosted: boolean, phase: ObservationPhase): QuoteBrowser => ({
  inspect: () => Promise.resolve(),
  execute: (input) =>
    Promise.resolve({
      id: randomUUID(),
      phase,
      input,
      durationMs: 1,
      timestamp: new Date().toISOString(),
      status: 'OK' as const,
      amount: invented(input),
      errorCode: null,
    }),
  close: () => Promise.resolve(),
});

const input = (weight: number, destination = 'lagos', express = false) => ({ weight, destination, express });
const scripts = {
  ...falsifyAndRevise,
  experiment: () => quoteBatch('experiment', [input(2), input(20, 'ibadan'), input(33, 'abeokuta', true)]),
  hypothesis: (request: Parameters<typeof quoteProposal>[0]) =>
    quoteProposal(request, {
      schemaVersion: 2,
      charges: [
        { id: 'a', when: [], amountMinor: 100, perUnitOf: null },
        { id: 'b', when: [], amountMinor: 3, perUnitOf: 'weight' },
      ],
      adjustments: [],
    }),
  adversarial: () => quoteBatch('adversarial', [input(48, 'ibadan', true), input(7, 'abeokuta')]),
};

const NOTHING = { pageOverflowPx: 0, clipped: [], smallText: [], smallTargets: [], lowContrast: [] };

test('an independent application is discovered, shown in its own inputs and currency, and compared', async ({
  page,
  app,
  reset,
}) => {
  const harness = reset({ scripts, quoteBrowser: standIn() });
  await openLanding(page, app);
  const card = page.getByRole('article', { name: 'Package Calculator' });
  await expect(card).toContainText('Independently developed by DevThompsxn, MIT licence.');
  await card.getByRole('button', { name: 'Start Discovery on Package Calculator' }).click();
  await waitForOutcome(page, 'Complete');
  await expect(page.getByText('three AI agents work on it')).toBeVisible();
  await expect(page.locator('[data-metric="Adversarial probes"] dd').first()).toHaveText('2');

  await openTab(page, 'Evidence');
  await expect(page.getByRole('columnheader', { name: 'Package weight (kg)' }).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Membership' })).toHaveCount(0);
  await openTab(page, 'Models');
  await expect(page.getByText('add NGN 3 for each unit of Package weight (kg)').first()).toBeVisible();
  await openTab(page, 'Verification');
  await expect(page.getByRole('row', { name: /Category combinations covered/ })).toContainText('6 of 6');
  await expect(page.getByRole('row', { name: /Amounts covered/ })).toHaveCount(0);
  await openTab(page, 'Generated code');
  // The same four languages as for LegacyMart, typed with this application's own inputs.
  await expect(page.getByText('Checking the model’s identity…')).toHaveCount(0);
  const source = page.getByLabel('C# source, PricingRules.cs');
  await expect(source).toContainText('public static long CalculatePrice(long weight, string destination, bool express)');
  await expect(source).toContainText('(BigInteger)(3L) * weight');
  await page.getByRole('radio', { name: 'Python' }).check();
  await expect(page.getByLabel('Python source, pricing_rules.py')).toContainText(
    'def calculate_price(weight: int, destination: str, express: bool) -> int:',
  );
  await expect(page.getByRole('button', { name: 'Download all four (ZIP)' })).toBeVisible();

  const asked = harness.requests.length;
  await openTab(page, 'Compare');
  await page.getByLabel('Package weight (kg) (whole number, 1 to 50)').fill('51');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Fill in every input' })).toBeVisible();
  await page.getByLabel('Package weight (kg) (whole number, 1 to 50)').fill('41');
  await page.getByLabel('Destination').selectOption('ibadan');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Latest comparison' })).toContainText('NGN 223');
  expect(harness.requests).toHaveLength(asked);
  // No amount of this application is ever written as dollars.
  await expect(page.locator('main')).not.toContainText('$');

  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ['Evidence', 'Models', 'Verification', 'Compare']) {
    await openTab(page, tab);
    expect(await auditPage(page), tab).toEqual(NOTHING);
  }
});
