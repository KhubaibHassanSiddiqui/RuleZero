// Just enough highlighting for the four generated files: comments, strings, numbers and keywords.
// It only labels pieces of text, which React then renders as text. Joined, the pieces are the source.
import type { Language } from './types';

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'plain';

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const KEYWORDS: Readonly<Record<Language, ReadonlySet<string>>> = {
  csharp: words('using namespace public static class enum long bool if throw new return nameof true false'),
  java: words('public private final class enum static long boolean if throw new return null true false'),
  typescript: words('export type function number boolean let const if throw new return typeof true false'),
  python: words('from import def if raise return or and not True False None int bool str'),
};

const SLASH = String.raw`\/\/.*`;
const HASH = String.raw`#.*`;
const STRING = String.raw`"""[^]*?"""|"[^"\n]*"|'[^'\n]*'`;

const pattern = (comment: string): RegExp =>
  new RegExp(`(${comment})|(${STRING})|(\\b\\d[\\d_]*[Ln]?\\b)|([A-Za-z_]\\w*)`, 'g');

function tokenizeLine(line: string, language: Language): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  for (const match of line.matchAll(pattern(language === 'python' ? HASH : SLASH))) {
    const [text, comment, string, number, word] = match;
    const kind: TokenKind | null = comment
      ? 'comment'
      : string
        ? 'string'
        : number
          ? 'number'
          : word && KEYWORDS[language].has(word)
            ? 'keyword'
            : null;
    if (kind === null) continue;
    if (match.index > at) tokens.push({ kind: 'plain', text: line.slice(at, match.index) });
    tokens.push({ kind, text });
    at = match.index + text.length;
  }
  if (at < line.length) tokens.push({ kind: 'plain', text: line.slice(at) });
  return tokens;
}

/** One list of tokens per line. The final newline of a file starts no extra line. */
export const highlight = (source: string, language: Language): Token[][] =>
  source
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => tokenizeLine(line, language));
