'use client';

import { useState } from 'react';
import type { ApiFailure } from '../../api/client';
import { explainFailure } from '../../api/errors';
import { Icon, Problem } from '../common';
import { api, putReport } from '../runtime';

/** The file is the server's reply, byte for byte, under the server's name. Nothing is built here. */
export function ExportButton({ runId, finished }: Readonly<{ runId: string; finished: boolean }>) {
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  const download = async () => {
    setState('loading');
    setFailure(null);
    const result = await api.exportRun(runId);
    if (!result.ok) {
      setState('idle');
      setFailure(result.failure);
      return;
    }
    const { body, filename } = result.data;
    putReport(runId, { state: 'ready', file: result.data });
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename ?? `rulezero-run-${runId}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    // After the browser has taken the file.
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 10_000);
    setState('done');
  };

  return (
    <div className="export">
      <button type="button" className="button" disabled={!finished || state === 'loading'} onClick={() => void download()}>
        <Icon name="download" />
        Download evidence (JSON)
      </button>
      <span role="status">
        {state === 'loading' ? 'Preparing the export…' : state === 'done' ? 'Export downloaded.' : ''}
      </span>
      {finished ? null : <p className="muted">Available once the run has finished.</p>}
      {failure ? <Problem explanation={explainFailure(failure, 'export')} /> : null}
    </div>
  );
}
