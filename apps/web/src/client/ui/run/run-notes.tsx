import type { Note } from '../../run/notes';
import { notesHeadline } from '../../run/notes';
import { Notice } from '../common';

const INTRO =
  'Routine notes are part of how a run protects itself: a reply that cannot be used is refused, and any step code takes on its own is named. The score above is measured the same way either way.';

function List({ notes }: Readonly<{ notes: readonly Note[] }>) {
  return (
    <ul className="note-list">
      {notes.map((note, index) => (
        <li key={index}>
          <strong>{note.title}.</strong> {note.detail} <code>{note.code}</code>
        </li>
      ))}
    </ul>
  );
}

/** Warnings are always in view. Routine notes stay closed until asked for. */
export function RunNotes({ notes }: Readonly<{ notes: readonly Note[] }>) {
  if (notes.length === 0) return null;
  const warnings = notes.filter((note) => note.kind === 'warning');
  const routine = notes.filter((note) => note.kind !== 'warning');
  return (
    <div className="run-notes">
      {warnings.length > 0 ? (
        <Notice tone="warning" title={warnings.length === 1 ? 'This run has a warning' : 'This run has warnings'}>
          <List notes={warnings} />
        </Notice>
      ) : null}
      {routine.length > 0 ? (
        <details>
          <summary>{notesHeadline(routine)}</summary>
          <p className="muted">{INTRO}</p>
          <List notes={routine} />
        </details>
      ) : null}
    </div>
  );
}
