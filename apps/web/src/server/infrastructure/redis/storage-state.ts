// The one read of the health check: it shows that storage answers, and whether the shared pause
// flag is set. Only the exact value the ledger scripts test for, '1', pauses.
import type { StorageReader } from '../../ports/script-runner';
import type { StorageState } from '../health';
import { contestKeyPrefix, ledgerKeys } from './run-ledger';

export async function readStorageState(reader: StorageReader, namespace: string): Promise<StorageState> {
  const value = await reader.get(ledgerKeys(contestKeyPrefix(namespace)).paused);
  return { paused: value === '1' };
}
