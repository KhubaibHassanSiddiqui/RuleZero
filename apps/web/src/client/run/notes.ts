// What a run's recorded notices mean, in plain words. The server records each as a `warning` event
// with a code and a short message. Most are routine: a step ordinary code took, or an agent reply
// that was refused. Only the rest are shown as warnings. The code stays visible for support.

export type NoteKind = 'code-step' | 'rejected-reply' | 'warning';

export interface Note {
  readonly kind: NoteKind;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
}

type Recorded = Readonly<{ code: string; message: string }>;

const ROLE_NAMES: Readonly<Record<string, string>> = {
  discovery: 'Discovery',
  experiment: 'Experiment',
  hypothesis: 'Hypothesis',
  adversarial: 'Adversarial',
};

const sentence = (text: string): string => {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
};

const WARNINGS: Readonly<Record<string, readonly [title: string, detail: string]>> = {
  CHALLENGE_BLOCKED: [
    'The rules were not fully challenged',
    'At least one planned attempt to prove the rules wrong did not run.',
  ],
  NO_FRESH_PROBE: ['A challenge tested nothing new', 'No new input was observed in that challenge.'],
  PREDICTION_NOT_A_PRICE: ['The rules gave no price for an input', 'It counts as a wrong prediction.'],
};

export function describeNote({ code, message }: Recorded): Note {
  if (code === 'BOUNDARY_SEARCH') {
    return {
      kind: 'code-step',
      code,
      title: 'Code checked where a price rule starts',
      detail: sentence(message),
    };
  }
  if (code === 'THRESHOLD_ADJUSTED') {
    return { kind: 'code-step', code, title: 'Code corrected the rules', detail: sentence(message) };
  }
  const [, role = '', what = ''] = /^(\w+) (reply rejected|call failed; no further model calls)$/.exec(message) ?? [];
  const agent = ROLE_NAMES[role] ? `The ${ROLE_NAMES[role]} agent` : 'An agent';
  if (what === 'reply rejected') {
    const reason =
      code === 'MODEL_TRUNCATED'
        ? 'was cut off at its length limit'
        : code === 'NOT_JSON'
          ? 'was not in the required format'
          : 'did not pass validation';
    return {
      kind: 'rejected-reply',
      code,
      title: 'An agent reply was rejected',
      detail: `${agent}’s reply ${reason}, so it was not used. It is asked once more only if the run’s limits allow.`,
    };
  }
  if (what !== '') {
    return { kind: 'warning', code, title: 'A model call failed', detail: `${agent}’s call failed. No further model calls were made.` };
  }
  const known = WARNINGS[code];
  return known
    ? { kind: 'warning', code, title: known[0], detail: known[1] }
    : { kind: 'warning', code, title: 'The run recorded a warning', detail: sentence(message) };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** One line for a closed panel: what kinds of notice there are, warnings first. */
export function notesHeadline(notes: readonly Note[]): string {
  const of = (kind: NoteKind) => notes.filter((note) => note.kind === kind).length;
  const parts = [
    of('warning') > 0 ? plural(of('warning'), 'warning', 'warnings') : '',
    of('rejected-reply') > 0 ? plural(of('rejected-reply'), 'agent reply rejected', 'agent replies rejected') : '',
    of('code-step') > 0 ? plural(of('code-step'), 'step taken by code', 'steps taken by code') : '',
  ].filter(Boolean);
  return `Run notes: ${parts.join(' · ')}`;
}
