// The four emitters of the general quote language. Each uses arbitrary-size integers for the sum and
// the multiplication, as the reference does: a legal model can pass the 64-bit range there.
import type { QuoteField, QuotePredicate } from '../../../shared/contract/quote-model';
import { blocks, braceRule, BPS_SCALE, digits, indent, slashComment } from '../shared';
import type { Condition, Language, PlannedRule } from '../types';
import { exampleValues, MAX_PRICE_MINOR, quoteHeaderLines, type QuotePlan } from './plan';

const OPERATORS = { eq: '==', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;
const HALF = digits(BPS_SCALE / 2);
const SCALE = digits(BPS_SCALE);
const LIMIT = digits(MAX_PRICE_MINOR);

type Integer = Extract<QuoteField, { kind: 'integer' }>;
const offStep = (field: Integer, name: string, not: string, suffix = ''): string =>
  `(${name} - ${digits(field.min)}${suffix}) % ${digits(field.step)}${suffix} ${not} 0${suffix}`;

const flagWords = (predicate: QuotePredicate, not: string): string =>
  predicate.value === true ? predicate.field : `${not}${predicate.field}`;

// ---- TypeScript --------------------------------------------------------------------------------

function typescriptCondition(predicate: QuotePredicate): string {
  if (typeof predicate.value === 'boolean') return flagWords(predicate, '!');
  if (typeof predicate.value === 'string') return `${predicate.field} === '${predicate.value}'`;
  const operator = predicate.op === 'eq' ? '===' : OPERATORS[predicate.op];
  return `${predicate.field} ${operator} ${digits(predicate.value)}`;
}

const typescriptRule = (comment: string, conditions: readonly QuotePredicate[], statement: string): string[] =>
  conditions.length === 0
    ? [`// ${comment}`, statement]
    : [`// ${comment}`, `if (${conditions.map(typescriptCondition).join(' && ')}) {`, `  ${statement}`, '}'];

function typescriptType(field: QuoteField): string {
  if (field.kind === 'integer') return 'number';
  if (field.kind === 'flag') return 'boolean';
  return field.values.map((value) => `'${value}'`).join(' | ');
}

function typescriptCheck(field: QuoteField): string[] {
  const { key } = field;
  if (field.kind === 'flag') {
    return [`if (typeof ${key} !== 'boolean') {`, `  throw new TypeError('${key} must be true or false');`, '}'];
  }
  if (field.kind === 'choice') {
    const known = `[${field.values.map((value) => `'${value}'`).join(', ')}]`;
    return [
      `if (typeof ${key} !== 'string' || !${known}.includes(${key})) {`,
      `  throw new TypeError('unknown ${key}');`,
      '}',
    ];
  }
  return [
    'if (',
    `  typeof ${key} !== 'number' ||`,
    `  !Number.isInteger(${key}) ||`,
    `  ${key} < ${digits(field.min)} ||`,
    `  ${key} > ${digits(field.max)} ||`,
    `  ${offStep(field, key, '!==')}`,
    ') {',
    `  throw new RangeError('${key} is outside the supported domain');`,
    '}',
  ];
}

function typescript(plan: QuotePlan): string {
  const literal = (value: number | string | boolean) => (typeof value === 'string' ? `'${value}'` : String(value));
  const body = blocks(
    plan.fields.flatMap(typescriptCheck),
    ['let total = BigInt(0);'],
    ...plan.charges.map((rule) =>
      typescriptRule(
        rule.comment,
        rule.conditions,
        rule.perUnitOf === null
          ? `total += BigInt(${digits(rule.amountMinor)});`
          : `total += BigInt(${digits(rule.amountMinor)}) * BigInt(${rule.perUnitOf});`,
      ),
    ),
    ['let adjustmentBps = 0;'],
    ...plan.adjustments.map((rule) =>
      typescriptRule(rule.comment, rule.conditions, `adjustmentBps += ${digits(rule.bps)};`),
    ),
    [
      `const factorBps = ${SCALE} + adjustmentBps;`,
      'if (total < BigInt(0) || factorBps < 0) {',
      "  throw new RangeError('the price is outside the supported range');",
      '}',
      '// Round half-up to the minor unit, once. BigInt division discards the remainder.',
      `const price = (total * BigInt(factorBps) + BigInt(${HALF})) / BigInt(${SCALE});`,
      `if (price > BigInt(${LIMIT})) {`,
      "  throw new RangeError('the price is outside the supported range');",
      '}',
      'return Number(price);',
    ],
  );
  return [
    ...slashComment(quoteHeaderLines(plan, `const price = calculatePrice(${exampleValues(plan.fields).map(literal).join(', ')});`)),
    '',
    'export function calculatePrice(',
    ...plan.fields.map((field) => `  ${field.key}: ${typescriptType(field)},`),
    '): number {',
    ...indent(body, 2),
    '}',
    '',
  ].join('\n');
}

// ---- Python ------------------------------------------------------------------------------------

function pythonCondition(predicate: QuotePredicate): string {
  if (typeof predicate.value === 'boolean') return flagWords(predicate, 'not ');
  if (typeof predicate.value === 'string') return `${predicate.field} == "${predicate.value}"`;
  return `${predicate.field} ${OPERATORS[predicate.op]} ${digits(predicate.value)}`;
}

const pythonRule = (comment: string, conditions: readonly QuotePredicate[], statement: string): string[] =>
  conditions.length === 0
    ? [`# ${comment}`, statement]
    : [`# ${comment}`, `if ${conditions.map(pythonCondition).join(' and ')}:`, `    ${statement}`];

function pythonCheck(field: QuoteField): string[] {
  const { key } = field;
  if (field.kind === 'flag') {
    return [`if not isinstance(${key}, bool):`, `    raise TypeError("${key} must be True or False")`];
  }
  if (field.kind === 'choice') {
    const known = `(${field.values.map((value) => `"${value}"`).join(', ')})`;
    return [`if not isinstance(${key}, str) or ${key} not in ${known}:`, `    raise ValueError("unknown ${key}")`];
  }
  return [
    `if isinstance(${key}, bool) or not isinstance(${key}, int):`,
    `    raise TypeError("${key} must be an int")`,
    `if ${key} < ${digits(field.min)} or ${key} > ${digits(field.max)} or ${offStep(field, key, '!=')}:`,
    `    raise ValueError("${key} is outside the supported domain")`,
  ];
}

function python(plan: QuotePlan): string {
  const type = (field: QuoteField) => (field.kind === 'integer' ? 'int' : field.kind === 'flag' ? 'bool' : 'str');
  const literal = (value: number | string | boolean) =>
    typeof value === 'string' ? `"${value}"` : typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value);
  const body = blocks(
    plan.fields.flatMap(pythonCheck),
    ['total = 0'],
    ...plan.charges.map((rule) =>
      pythonRule(
        rule.comment,
        rule.conditions,
        rule.perUnitOf === null
          ? `total += ${digits(rule.amountMinor)}`
          : `total += ${digits(rule.amountMinor)} * ${rule.perUnitOf}`,
      ),
    ),
    ['adjustment_bps = 0'],
    ...plan.adjustments.map((rule) => pythonRule(rule.comment, rule.conditions, `adjustment_bps += ${digits(rule.bps)}`)),
    [
      `factor_bps = ${SCALE} + adjustment_bps`,
      'if total < 0 or factor_bps < 0:',
      '    raise ValueError("the price is outside the supported range")',
      '# Round half-up to the minor unit, once.',
      `price = (total * factor_bps + ${HALF}) // ${SCALE}`,
      `if price > ${LIMIT}:`,
      '    raise ValueError("the price is outside the supported range")',
      'return price',
    ],
  );
  return [
    ...quoteHeaderLines(plan, `price = calculate_price(${exampleValues(plan.fields).map(literal).join(', ')})`).map(
      (line) => (line === '' ? '#' : `# ${line}`),
    ),
    '',
    '',
    `def calculate_price(${plan.fields.map((field) => `${field.key}: ${type(field)}`).join(', ')}) -> int:`,
    '    """Return the price in whole minor units."""',
    ...indent(body, 4),
    '',
  ].join('\n');
}

// ---- C# and Java -------------------------------------------------------------------------------

/** A condition in a brace language; `text` writes a comparison with a choice value. */
const braceCondition = (predicate: QuotePredicate, text: (field: string, value: string) => string): string => {
  if (typeof predicate.value === 'boolean') return flagWords(predicate, '!');
  if (typeof predicate.value === 'string') return text(predicate.field, predicate.value);
  return `${predicate.field} ${OPERATORS[predicate.op]} ${digits(predicate.value)}L`;
};

/** The shared brace-rule layout takes the first language's rule shape: only the conditions differ. */
function braceLines(
  comment: string,
  conditions: readonly QuotePredicate[],
  statement: string,
  render: (entry: QuotePredicate) => string,
): string[] {
  const shaped = { conditions: conditions as unknown as readonly Condition[], effect: 0 } satisfies PlannedRule;
  return braceRule(shaped, comment, statement, (entry) => render(entry as unknown as QuotePredicate));
}

const braceType = (field: QuoteField, text: string, flag: string): string =>
  field.kind === 'integer' ? 'long' : field.kind === 'flag' ? flag : text;

function csharp(plan: QuotePlan): string {
  const render = (entry: QuotePredicate) => braceCondition(entry, (field, value) => `${field} == "${value}"`);
  const checks = plan.fields.flatMap((field) => {
    const { key } = field;
    if (field.kind === 'flag') return [];
    const test =
      field.kind === 'choice'
        ? field.values.map((value) => `${key} != "${value}"`).join(' && ')
        : `${key} < ${digits(field.min)}L || ${key} > ${digits(field.max)}L || ${offStep(field, key, '!=', 'L')}`;
    const message = field.kind === 'choice' ? `unknown ${key}` : `${key} is outside the supported domain`;
    return [`if (${test})`, '{', `    throw new ArgumentOutOfRangeException(nameof(${key}), "${message}");`, '}'];
  });
  const outside = '    throw new InvalidOperationException("the price is outside the supported range");';
  const body = blocks(
    checks,
    ['BigInteger total = BigInteger.Zero;'],
    ...plan.charges.map((rule) =>
      braceLines(
        rule.comment,
        rule.conditions,
        rule.perUnitOf === null
          ? `total += ${digits(rule.amountMinor)}L;`
          : `total += (BigInteger)(${digits(rule.amountMinor)}L) * ${rule.perUnitOf};`,
        render,
      ),
    ),
    ['long adjustmentBps = 0L;'],
    ...plan.adjustments.map((rule) =>
      braceLines(rule.comment, rule.conditions, `adjustmentBps += ${digits(rule.bps)}L;`, render),
    ),
    [
      `long factorBps = ${SCALE}L + adjustmentBps;`,
      'if (total < BigInteger.Zero || factorBps < 0L)',
      '{',
      outside,
      '}',
      '// Round half-up to the minor unit, once.',
      `BigInteger price = (total * factorBps + ${HALF}L) / ${SCALE}L;`,
      `if (price > ${LIMIT}L)`,
      '{',
      outside,
      '}',
      'return (long)price;',
    ],
  );
  const literal = (value: number | string | boolean) =>
    typeof value === 'string' ? `"${value}"` : typeof value === 'boolean' ? String(value) : `${value}L`;
  const parameters = plan.fields.map((field) => `${braceType(field, 'string', 'bool')} ${field.key}`).join(', ');
  return [
    ...slashComment(
      quoteHeaderLines(plan, `long price = PricingRules.CalculatePrice(${exampleValues(plan.fields).map(literal).join(', ')});`),
    ),
    '',
    'using System;',
    'using System.Numerics;',
    '',
    'namespace RuleZeroPricing;',
    '',
    'public static class PricingRules',
    '{',
    `    public static long CalculatePrice(${parameters})`,
    '    {',
    ...indent(body, 8),
    '    }',
    '}',
    '',
  ].join('\n');
}

function java(plan: QuotePlan): string {
  const render = (entry: QuotePredicate) => braceCondition(entry, (field, value) => `"${value}".equals(${field})`);
  const checks = plan.fields.flatMap((field) => {
    const { key } = field;
    if (field.kind === 'flag') return [];
    const test =
      field.kind === 'choice'
        ? field.values.map((value) => `!"${value}".equals(${key})`).join(' && ')
        : `${key} < ${digits(field.min)}L || ${key} > ${digits(field.max)}L || ${offStep(field, key, '!=', 'L')}`;
    const message = field.kind === 'choice' ? `unknown ${key}` : `${key} is outside the supported domain`;
    return [`if (${test}) {`, `    throw new IllegalArgumentException("${message}");`, '}'];
  });
  const outside = '    throw new IllegalStateException("the price is outside the supported range");';
  const big = (value: string) => `BigInteger.valueOf(${value})`;
  const body = blocks(
    checks,
    ['BigInteger total = BigInteger.ZERO;'],
    ...plan.charges.map((rule) =>
      braceLines(
        rule.comment,
        rule.conditions,
        rule.perUnitOf === null
          ? `total = total.add(${big(`${digits(rule.amountMinor)}L`)});`
          : `total = total.add(${big(`${digits(rule.amountMinor)}L`)}.multiply(${big(rule.perUnitOf)}));`,
        render,
      ),
    ),
    ['long adjustmentBps = 0L;'],
    ...plan.adjustments.map((rule) =>
      braceLines(rule.comment, rule.conditions, `adjustmentBps += ${digits(rule.bps)}L;`, render),
    ),
    [
      `long factorBps = ${SCALE}L + adjustmentBps;`,
      'if (total.signum() < 0 || factorBps < 0L) {',
      outside,
      '}',
      '// Round half-up to the minor unit, once.',
      `BigInteger price = total.multiply(${big('factorBps')}).add(${big(`${HALF}L`)}).divide(${big(`${SCALE}L`)});`,
      `if (price.compareTo(${big(`${LIMIT}L`)}) > 0) {`,
      outside,
      '}',
      'return price.longValueExact();',
    ],
  );
  const literal = (value: number | string | boolean) =>
    typeof value === 'string' ? `"${value}"` : typeof value === 'boolean' ? String(value) : `${value}L`;
  const parameters = plan.fields.map((field) => `${braceType(field, 'String', 'boolean')} ${field.key}`).join(', ');
  return [
    ...slashComment(
      quoteHeaderLines(plan, `long price = PricingRules.calculatePrice(${exampleValues(plan.fields).map(literal).join(', ')});`),
    ),
    '',
    'import java.math.BigInteger;',
    '',
    'public final class PricingRules {',
    '    private PricingRules() {',
    '    }',
    '',
    `    public static long calculatePrice(${parameters}) {`,
    ...indent(openBraces(body), 8),
    '    }',
    '}',
    '',
  ].join('\n');
}

/** Java style puts a rule's opening brace on its `if` line. */
function openBraces(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const previous = out.at(-1);
    if (line === '{' && previous?.startsWith('if (')) out[out.length - 1] = `${previous} {`;
    else out.push(line);
  }
  return out;
}

export const QUOTE_EMITTERS: Readonly<Record<Language, (plan: QuotePlan) => string>> = {
  csharp,
  typescript,
  python,
  java,
};
