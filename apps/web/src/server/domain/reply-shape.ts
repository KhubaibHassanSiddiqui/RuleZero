// What may be kept of a model reply that was not used: enough to reproduce a formatting or length
// failure, and none of its content.
export interface ReplyOutline {
  readonly chars: number;
  readonly opening: 'OBJECT' | 'FENCE' | 'OTHER' | 'EMPTY';
}

export function outlineReply(text: string): ReplyOutline {
  const start = text.trimStart();
  const opening =
    start === '' ? 'EMPTY' : start.startsWith('{') ? 'OBJECT' : start.startsWith('```') ? 'FENCE' : 'OTHER';
  return { chars: text.length, opening };
}
