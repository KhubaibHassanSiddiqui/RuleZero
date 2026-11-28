// What may be kept of a model reply that was not used: enough to reproduce a formatting or length
// failure, and none of its content.
export interface ReplyOutline {
  readonly chars: number;
  readonly opening: 'OBJECT' | 'FENCE' | 'OTHER' | 'EMPTY';
  /** Position of the first `{`, or null: tells text before an object from no object at all. */
  readonly firstBraceAt: number | null;
  readonly endsWithBrace: boolean;
}

export function outlineReply(text: string): ReplyOutline {
  const start = text.trimStart();
  const opening =
    start === '' ? 'EMPTY' : start.startsWith('{') ? 'OBJECT' : start.startsWith('```') ? 'FENCE' : 'OTHER';
  const brace = text.indexOf('{');
  return {
    chars: text.length,
    opening,
    firstBraceAt: brace < 0 ? null : brace,
    endsWithBrace: text.trimEnd().endsWith('}'),
  };
}
