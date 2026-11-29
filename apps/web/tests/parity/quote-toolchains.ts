// Compiles and runs sources of the general quote language with each real toolchain. TEST ONLY: the
// only sources built here come from the generator and the synthetic corpus.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LANGUAGE_INFO, type Language } from '../../src/client/codegen/types';
import type { QuoteDomain, QuoteField } from '../../src/shared/contract/quote-model';
import { dotnetSdk, exec, inFreshFolder, javaBin, parse, TOOLCHAINS, write, replaceOnce, type BatchResult } from './toolchains';

export interface QuoteModule {
  readonly id: string;
  readonly domainId: string;
  readonly domain: QuoteDomain;
  readonly source: string;
}

export interface QuoteBatch {
  readonly modules: readonly QuoteModule[];
  /** Per domain: one input per line, tab-separated in field order, a flag as 1 or 0. */
  readonly cases: ReadonlyMap<string, string>;
}

export interface QuoteToolchain {
  readonly version: string;
  run(batch: QuoteBatch): BatchResult;
}

const casesFile = (domainId: string) => `cases-${domainId}.txt`;

const writeCases = (folder: string, batch: QuoteBatch) => {
  for (const [domainId, text] of batch.cases) write(folder, casesFile(domainId), text);
};

/** Inputs to the print-shop function that every language must refuse: name, arguments, error type. */
export const QUOTE_PROBES: Readonly<Record<Language, readonly (readonly [string, string, string])[]>> = {
  typescript: [
    ['below-minimum', "0, 'plain', true", 'RangeError'],
    ['above-maximum', "204, 'plain', true", 'RangeError'],
    ['off-step', "6, 'plain', true", 'RangeError'],
    ['fraction', "4.5, 'plain', true", 'RangeError'],
    ['number-text', "'4', 'plain', true", 'RangeError'],
    ['choice-unknown', "4, 'vellum', true", 'TypeError'],
    ['choice-case', "4, 'Plain', true", 'TypeError'],
    ['choice-null', '4, null, true', 'TypeError'],
    ['flag-text', "4, 'plain', 'false'", 'TypeError'],
    ['flag-number', "4, 'plain', 0", 'TypeError'],
  ],
  python: [
    ['below-minimum', '0, "plain", True', 'ValueError'],
    ['above-maximum', '204, "plain", True', 'ValueError'],
    ['off-step', '6, "plain", True', 'ValueError'],
    ['huge', '10**30, "plain", True', 'ValueError'],
    ['number-float', '4.0, "plain", True', 'TypeError'],
    ['number-bool', 'True, "plain", True', 'TypeError'],
    ['choice-unknown', '4, "vellum", True', 'ValueError'],
    ['choice-null', '4, None, True', 'ValueError'],
    ['flag-number', '4, "plain", 1', 'TypeError'],
    ['flag-text', '4, "plain", "true"', 'TypeError'],
  ],
  csharp: [
    ['below-minimum', '0L, "plain", true', 'ArgumentOutOfRangeException'],
    ['above-maximum', '204L, "plain", true', 'ArgumentOutOfRangeException'],
    ['off-step', '6L, "plain", true', 'ArgumentOutOfRangeException'],
    ['smallest-long', 'long.MinValue, "plain", true', 'ArgumentOutOfRangeException'],
    ['largest-long', 'long.MaxValue, "plain", true', 'ArgumentOutOfRangeException'],
    ['choice-unknown', '4L, "vellum", true', 'ArgumentOutOfRangeException'],
    ['choice-case', '4L, "Plain", true', 'ArgumentOutOfRangeException'],
    ['choice-null', '4L, null!, true', 'ArgumentOutOfRangeException'],
  ],
  java: [
    ['below-minimum', '0L, "plain", true', 'IllegalArgumentException'],
    ['above-maximum', '204L, "plain", true', 'IllegalArgumentException'],
    ['off-step', '6L, "plain", true', 'IllegalArgumentException'],
    ['smallest-long', 'Long.MIN_VALUE, "plain", true', 'IllegalArgumentException'],
    ['largest-long', 'Long.MAX_VALUE, "plain", true', 'IllegalArgumentException'],
    ['choice-unknown', '4L, "vellum", true', 'IllegalArgumentException'],
    ['choice-case', '4L, "Plain", true', 'IllegalArgumentException'],
    ['choice-null', '4L, null, true', 'IllegalArgumentException'],
  ],
};

/** The error each language raises where the reference says a model gives no price. */
export const NO_PRICE: Readonly<Record<Language, string>> = {
  typescript: 'E:RangeError',
  python: 'E:ValueError',
  csharp: 'E:InvalidOperationException',
  java: 'E:IllegalStateException',
};

function typescriptQuote(): QuoteToolchain | null {
  const base = TOOLCHAINS.typescript();
  if (base === null) return null;
  const tsc = resolve('node_modules/typescript/bin/tsc');
  return {
    version: base.version,
    run: (batch) =>
      inFreshFolder((folder) => {
        const { modules } = batch;
        for (const entry of modules) write(folder, `${entry.id}.ts`, entry.source);
        write(folder, 'package.json', '{"type":"module"}');
        write(
          folder,
          'tsconfig.json',
          JSON.stringify({
            compilerOptions: {
              target: 'ES2020', lib: ['ES2020', 'ES2016.Array.Include'], module: 'ES2020', moduleResolution: 'bundler',
              strict: true, noUnusedLocals: true, noImplicitReturns: true, exactOptionalPropertyTypes: true,
              types: [], outDir: 'out', rootDir: '.',
            },
            files: modules.map((entry) => `${entry.id}.ts`),
          }),
        );
        exec(process.execPath, [tsc, '-p', 'tsconfig.json'], folder);
        writeCases(folder, batch);
        const argument = (field: QuoteField, at: number) =>
          field.kind === 'integer' ? `Number(c[${at}])` : field.kind === 'flag' ? `c[${at}] === '1'` : `c[${at}]`;
        write(
          folder,
          'driver.mjs',
          [
            "import { readFileSync } from 'node:fs';",
            ...modules.map((m) => `import { calculatePrice as ${m.id} } from './out/${m.id}.js';`),
            "const rows = (file) => readFileSync(file, 'utf8').split('\\n').filter(Boolean).map((line) => line.split('\\t'));",
            'const run = (id, file, call) => {',
            "  const out = rows(file).map((c) => { try { return String(call(c)); } catch (error) { return `E:${error.name}`; } });",
            "  console.log(`prices\\t${id}\\t${out.join(',')}`);",
            '};',
            ...modules.map(
              (m) => `run('${m.id}', '${casesFile(m.domainId)}', (c) => ${m.id}(${m.domain.fields.map(argument).join(', ')}));`,
            ),
            'const probe = (name, call) => {',
            '  try { console.log(`probe\\t${name}\\tACCEPT:${call()}`); }',
            '  catch (error) { console.log(`probe\\t${name}\\tREJECT:${error.name}`); }',
            '};',
            ...QUOTE_PROBES.typescript.map(([name, args]) => `probe('${name}', () => ${modules[0]?.id}(${args}));`),
            '',
          ].join('\n'),
        );
        return parse(exec(process.execPath, ['driver.mjs'], folder));
      }),
  };
}

function pythonQuote(): QuoteToolchain | null {
  const base = TOOLCHAINS.python();
  const command = base?.command;
  if (!base || command === undefined) return null;
  return {
    version: base.version,
    run: (batch) =>
      inFreshFolder((folder) => {
        const { modules } = batch;
        for (const entry of modules) write(folder, `${entry.id}.py`, entry.source);
        writeCases(folder, batch);
        const argument = (field: QuoteField, at: number) =>
          field.kind === 'integer' ? `int(c[${at}])` : field.kind === 'flag' ? `c[${at}] == "1"` : `c[${at}]`;
        write(
          folder,
          'driver.py',
          [
            'import importlib, os, sys',
            'here = os.path.dirname(os.path.abspath(__file__))',
            'sys.path.insert(0, here)',
            'def rows(name):',
            '    with open(os.path.join(here, name)) as handle:',
            '        return [line.split("\\t") for line in handle.read().split("\\n") if line]',
            'def one(call, c):',
            '    try:',
            '        value = call(c)',
            '        return str(value) if type(value) is int else "E:NotAnInt"',
            '    except Exception as error:',
            '        return "E:" + type(error).__name__',
            'def run(name, file, make):',
            '    price = importlib.import_module(name).calculate_price',
            '    print("prices\\t" + name + "\\t" + ",".join(one(lambda c: make(price, c), c) for c in rows(file)))',
            ...modules.map(
              (m) =>
                `run("${m.id}", "${casesFile(m.domainId)}", lambda price, c: price(${m.domain.fields.map(argument).join(', ')}))`,
            ),
            `first = importlib.import_module("${modules[0]?.id}").calculate_price`,
            'def probe(name, call):',
            '    try:',
            '        print("probe\\t" + name + "\\tACCEPT:" + str(call()))',
            '    except Exception as error:',
            '        print("probe\\t" + name + "\\tREJECT:" + type(error).__name__)',
            ...QUOTE_PROBES.python.map(([name, args]) => `probe("${name}", lambda: first(${args}))`),
            '',
          ].join('\n'),
        );
        return parse(execFileSync(command, ['-I', '-B', '-W', 'error', 'driver.py'], { cwd: folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240_000 }));
      }),
  };
}

function csharpQuote(): QuoteToolchain | null {
  const sdk = dotnetSdk();
  if (sdk === null) return null;
  return {
    version: sdk.version,
    run: (batch) => {
      const { modules } = batch;
      // The first file exactly as downloaded, alone, as a library.
      inFreshFolder((folder) => {
        write(folder, LANGUAGE_INFO.csharp.filename, modules[0]?.source ?? '');
        write(folder, 'Standalone.csproj', sdk.project('Library'));
        sdk.build(folder);
      });
      return inFreshFolder((folder) => {
        for (const entry of modules) {
          write(folder, `${entry.id}.cs`, replaceOnce(entry.source, 'namespace RuleZeroPricing;', `namespace RuleZeroPricing.${entry.id.toUpperCase()};`));
        }
        const argument = (field: QuoteField, at: number) =>
          field.kind === 'integer' ? `long.Parse(c[${at}])` : field.kind === 'flag' ? `c[${at}] == "1"` : `c[${at}]`;
        const first = `RuleZeroPricing.${(modules[0]?.id ?? '').toUpperCase()}.PricingRules`;
        write(
          folder,
          'Driver.cs',
          [
            'using System;',
            'using System.IO;',
            'using System.Linq;',
            'internal static class Driver',
            '{',
            '    private static string Safe(Func<long> call)',
            '    {',
            '        try { return call().ToString(System.Globalization.CultureInfo.InvariantCulture); }',
            '        catch (Exception error) { return "E:" + error.GetType().Name; }',
            '    }',
            '    private static void Run(string id, string file, Func<string[], long> price)',
            '    {',
            '        var rows = File.ReadAllLines(file).Where(line => line.Length > 0).Select(line => line.Split(\'\\t\'));',
            '        Console.WriteLine("prices\\t" + id + "\\t" + string.Join(",", rows.Select(c => Safe(() => price(c)))));',
            '    }',
            '    private static void Probe(string name, Func<long> call)',
            '    {',
            '        try { Console.WriteLine("probe\\t" + name + "\\tACCEPT:" + call()); }',
            '        catch (Exception error) { Console.WriteLine("probe\\t" + name + "\\tREJECT:" + error.GetType().Name); }',
            '    }',
            '    private static void Main()',
            '    {',
            ...modules.map(
              (m) =>
                `        Run("${m.id}", "${casesFile(m.domainId)}", c => RuleZeroPricing.${m.id.toUpperCase()}.PricingRules.CalculatePrice(${m.domain.fields.map(argument).join(', ')}));`,
            ),
            ...QUOTE_PROBES.csharp.map(([name, args]) => `        Probe("${name}", () => ${first}.CalculatePrice(${args}));`),
            '    }',
            '}',
            '',
          ].join('\n'),
        );
        write(folder, 'Harness.csproj', sdk.project('Exe'));
        writeCases(folder, batch);
        sdk.build(folder);
        return parse(exec(sdk.command, [join('out', 'Harness.dll')], folder, sdk.quiet));
      });
    },
  };
}

function javaQuote(): QuoteToolchain | null {
  const base = TOOLCHAINS.java();
  const bin = javaBin();
  if (base === null || bin === null) return null;
  const exe = process.platform === 'win32' ? '.exe' : '';
  const javac = join(bin, `javac${exe}`);
  const flags = ['--release', '17', '-Xlint:all', '-Werror', '-encoding', 'UTF-8', '-d', 'out'];
  return {
    version: base.version,
    run: (batch) => {
      const { modules } = batch;
      const name = LANGUAGE_INFO.java.filename;
      inFreshFolder((folder) => {
        write(folder, name, modules[0]?.source ?? '');
        exec(javac, [...flags, name], folder);
      });
      return inFreshFolder((folder) => {
        const files: string[] = [];
        for (const entry of modules) {
          mkdirSync(join(folder, entry.id));
          write(folder, join(entry.id, name), `package ${entry.id};\n\n${entry.source}`);
          files.push(`${entry.id}/${name}`);
        }
        const argument = (field: QuoteField, at: number) =>
          field.kind === 'integer' ? `Long.parseLong(c[${at}])` : field.kind === 'flag' ? `c[${at}].equals("1")` : `c[${at}]`;
        const first = `${modules[0]?.id}.PricingRules`;
        write(
          folder,
          'Driver.java',
          [
            'import java.nio.file.*;',
            'import java.util.*;',
            'import java.util.function.*;',
            'public final class Driver {',
            '    static void run(String id, String file, ToLongFunction<String[]> price) throws Exception {',
            '        StringJoiner out = new StringJoiner(",");',
            '        for (String line : Files.readAllLines(Path.of(file))) {',
            '            if (line.isEmpty()) continue;',
            '            String[] c = line.split("\\t");',
            '            try { out.add(Long.toString(price.applyAsLong(c))); }',
            '            catch (RuntimeException error) { out.add("E:" + error.getClass().getSimpleName()); }',
            '        }',
            '        System.out.println("prices\\t" + id + "\\t" + out);',
            '    }',
            '    static void probe(String name, LongSupplier call) {',
            '        try { System.out.println("probe\\t" + name + "\\tACCEPT:" + call.getAsLong()); }',
            '        catch (RuntimeException error) { System.out.println("probe\\t" + name + "\\tREJECT:" + error.getClass().getSimpleName()); }',
            '    }',
            ...modules.map(
              (m) =>
                `    static void ${m.id}() throws Exception { run("${m.id}", "${casesFile(m.domainId)}", c -> ${m.id}.PricingRules.calculatePrice(${m.domain.fields.map(argument).join(', ')})); }`,
            ),
            '    public static void main(String[] args) throws Exception {',
            ...modules.map((m) => `        ${m.id}();`),
            ...QUOTE_PROBES.java.map(([probe, args]) => `        probe("${probe}", () -> ${first}.calculatePrice(${args}));`),
            '    }',
            '}',
            '',
          ].join('\n'),
        );
        writeCases(folder, batch);
        exec(javac, [...flags, 'Driver.java', ...files], folder);
        return parse(exec(join(bin, `java${exe}`), ['-cp', 'out', 'Driver'], folder));
      });
    },
  };
}

export const QUOTE_TOOLCHAINS: Readonly<Record<Language, () => QuoteToolchain | null>> = {
  csharp: csharpQuote,
  typescript: typescriptQuote,
  python: pythonQuote,
  java: javaQuote,
};
