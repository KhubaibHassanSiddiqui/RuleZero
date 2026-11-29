// What a run's recorded notices are called on screen: routine ones must not read as warnings, and a
// real one must not be hidden among them.
import { describe, expect, it } from 'vitest';
import { describeNote, notesHeadline } from '../../src/client/run/notes';
import { resultHeadline } from '../../src/client/ui/run/result-summary';
import { PACKAGE_CALCULATOR } from '../../src/shared/target-catalog';
import type { VerificationSummary } from '../../src/shared/contract/verification-summary';

describe('run notes', () => {
  it('calls code’s own steps routine and keeps the server’s account of them', () => {
    const search = describeNote({
      code: 'BOUNDARY_SEARCH',
      message: 'code, not an agent, submitted 2 inputs to locate amount thresholds',
    });
    expect(search).toMatchObject({
      kind: 'code-step',
      detail: 'Code, not an agent, submitted 2 inputs to locate amount thresholds.',
    });
    expect(describeNote({ code: 'THRESHOLD_ADJUSTED', message: 'Code, not an agent, moved 1 threshold.' }).kind).toBe(
      'code-step',
    );
  });

  it.each([
    ['NOT_JSON', 'experiment reply rejected', 'The Experiment agent’s reply was not in the required format'],
    ['MODEL_TRUNCATED', 'hypothesis reply rejected', 'The Hypothesis agent’s reply was cut off at its length limit'],
    ['INVALID_MODEL', 'hypothesis reply rejected', 'did not pass validation'],
  ])('calls a refused reply (%s) routine, and promises no retry', (code, message, expected) => {
    const note = describeNote({ code, message });
    expect(note).toMatchObject({ kind: 'rejected-reply', code });
    expect(note.detail).toContain(expected);
    expect(note.detail).toContain('only if the run’s limits allow');
  });

  it.each([
    ['CHALLENGE_BLOCKED', 'the strongest candidate was not challenged'],
    ['NO_FRESH_PROBE', 'no new input was observed; nothing was tested'],
    ['PREDICTION_NOT_A_PRICE', 'the model gave no price for an input'],
    ['MODEL_TIMEOUT', 'adversarial call failed; no further model calls'],
    ['SOMETHING_NEW', 'something unforeseen happened'],
  ])('keeps %s a warning', (code, message) => {
    expect(describeNote({ code, message }).kind).toBe('warning');
  });

  it('counts each kind in the closed panel’s line', () => {
    const notes = [
      describeNote({ code: 'NOT_JSON', message: 'experiment reply rejected' }),
      describeNote({ code: 'MODEL_TRUNCATED', message: 'experiment reply rejected' }),
      describeNote({ code: 'BOUNDARY_SEARCH', message: 'code, not an agent, submitted 1 input' }),
    ];
    expect(notesHeadline(notes)).toBe('Run notes: 2 agent replies rejected · 1 step taken by code');
  });
});

describe('the result headline', () => {
  const summary = (passed: number, valid: number, accuracy: number | null) =>
    ({ passed, valid, accuracy }) as unknown as VerificationSummary;

  it('states the recorded counts, and never a score that was not measured', () => {
    expect(resultHeadline(summary(30, 30, 1))).toBe('30 of 30 unseen inputs matched exactly (100%)');
    expect(resultHeadline(summary(23, 30, 23 / 30))).toContain('23 of 30');
    expect(resultHeadline(summary(0, 0, null))).toBe('No verified score for this run');
    expect(resultHeadline(null)).toBe('No verified score for this run');
  });
});

describe('the registered application’s caution', () => {
  it('is its first disclosure, fits a run limitation and tells people to reload', () => {
    expect(PACKAGE_CALCULATOR.disclosures[0]).toBe(PACKAGE_CALCULATOR.caution);
    expect(PACKAGE_CALCULATOR.caution.length).toBeLessThanOrEqual(300);
    expect(PACKAGE_CALCULATOR.caution).toContain('Reload before every calculation');
    // What was observed is said as observed: no price, and no certainty about the cause.
    expect(PACKAGE_CALCULATOR.caution).toContain('likely a bug');
    expect(PACKAGE_CALCULATOR.caution).not.toMatch(/\d/);
  });
});
