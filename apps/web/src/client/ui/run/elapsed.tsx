'use client';

import type { RunEvent } from '../../../shared/contract/events';
import type { RunSnapshot } from '../../../shared/contract/snapshot';
import { formatElapsed } from '../../format';
import { isTerminal } from '../../run/status';
import { elapsedMs } from '../../run/view-model';
import { useNow } from '../hooks';

/** The only thing that redraws each second, so that the rest of the workspace redraws only for data. */
export function Elapsed({
  snapshot,
  events,
  unknown,
}: Readonly<{ snapshot: RunSnapshot | null; events: readonly RunEvent[]; unknown: string }>) {
  const now = useNow(snapshot !== null && !isTerminal(snapshot.status));
  const elapsed = elapsedMs(snapshot, events, now);
  return <>{elapsed === null ? unknown : formatElapsed(elapsed)}</>;
}
