// Compiles and runs generated sources with each language's real toolchain, in a throwaway folder.
// TEST ONLY: the only sources ever built here come from the generator and synthetic test models.
// Nothing in the application can reach this code, and it needs no network and no package.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { LANGUAGE_INFO, type Language } from '../../src/client/codegen/types';

export interface Module {
  /** Lower-case letters and digits: used as a file, namespace or package name. */
  readonly id: string;
  readonly source: string;
}

export interface Batch {
  readonly modules: readonly Module[];
  /** One input per line: `amount membership region weekend(0|1)`. */
  readonly cases: string;
}

export interface BatchResult {
  /** Per module, one entry per case: cents, or `E:<error type>`. */
  readonly prices: ReadonlyMap<string, readonly string[]>;
  /** Per invalid-input probe on the first module: `REJECT:<error type>` or `ACCEPT:<cents>`. */
  readonly probes: ReadonlyMap<string, string>;
}

export interface Toolchain {
  readonly version: string;
  /** The interpreter, where a test needs to call it again. */
  readonly command?: string;
  run(batch: Batch): BatchResult;
}

const EXE = process.platform === 'win32' ? '.exe' : '';

export function exec(command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): string {
  try {
    return execFileSync(command, args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 240_000,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    const output = `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`.trim().slice(0, 6_000);
    throw new Error(`${command} ${args.join(' ')} failed\n${output || failed.message}`, { cause: error });
  }
}

/** The command's own report of its version, or null when it cannot be run. */
function versionOf(command: string, args: readonly string[]): string | null {
  try {
    return execFileSync(command, args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
}

export function inFreshFolder<T>(work: (folder: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'rz-parity-'));
  try {
    return work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export const write = (folder: string, name: string, content: string) => {
  writeFileSync(join(folder, name), content);
};

/** Replaces exactly one occurrence, so that a changed generator cannot slip past the harness. */
export function replaceOnce(text: string, from: string, to: string): string {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`expected exactly one "${from}", found ${parts.length - 1}`);
  return parts.join(to);
}

export function parse(output: string): BatchResult {
  const prices = new Map<string, string[]>();
  const probes = new Map<string, string>();
  for (const line of output.split('\n').map((entry) => entry.trimEnd())) {
    if (line === '') continue;
    const [kind, name, value, ...rest] = line.split('\t');
    if (rest.length > 0 || name === undefined || value === undefined) throw new Error(`malformed output: ${line.slice(0, 200)}`);
    if (kind === 'prices') prices.set(name, value.split(','));
    else if (kind === 'probe') probes.set(name, value);
    else throw new Error(`malformed output: ${line.slice(0, 200)}`);
  }
  return { prices, probes };
}

// ---- TypeScript --------------------------------------------------------------------------------

/** Inputs a JavaScript caller can pass and the reference evaluator's schema refuses. */
export const TYPESCRIPT_PROBES: readonly (readonly [string, string, string])[] = [
  ['zero', "0, 'gold', 'domestic', true", 'RangeError'],
  ['below-minimum', "99, 'gold', 'domestic', true", 'RangeError'],
  ['above-maximum', "50100, 'gold', 'domestic', true", 'RangeError'],
  ['between-dollars', "150, 'gold', 'domestic', true", 'RangeError'],
  ['fraction', "100.5, 'gold', 'domestic', true", 'RangeError'],
  ['negative', "-100, 'gold', 'domestic', true", 'RangeError'],
  ['huge', "4294967396, 'gold', 'domestic', true", 'RangeError'],
  ['not-a-number', "NaN, 'gold', 'domestic', true", 'RangeError'],
  ['infinity', "Infinity, 'gold', 'domestic', true", 'RangeError'],
  ['amount-text', "'100', 'gold', 'domestic', true", 'RangeError'],
  ['amount-bigint', "100n, 'gold', 'domestic', true", 'RangeError'],
  ['amount-boolean', "true, 'gold', 'domestic', true", 'RangeError'],
  ['amount-null', "null, 'gold', 'domestic', true", 'RangeError'],
  ['amount-object', "{ valueOf: () => 100 }, 'gold', 'domestic', true", 'RangeError'],
  ['membership-case', "100, 'Gold', 'domestic', true", 'TypeError'],
  ['membership-empty', "100, '', 'domestic', true", 'TypeError'],
  ['membership-unknown', "100, 'vip', 'domestic', true", 'TypeError'],
  ['membership-null', "100, null, 'domestic', true", 'TypeError'],
  ['region-unknown', "100, 'gold', 'overseas', true", 'TypeError'],
  ['region-null', "100, 'gold', undefined, true", 'TypeError'],
  ['weekend-text', "100, 'gold', 'domestic', 'false'", 'TypeError'],
  ['weekend-number', "100, 'gold', 'domestic', 0", 'TypeError'],
  ['weekend-null', "100, 'gold', 'domestic', null", 'TypeError'],
];

function typescriptToolchain(): Toolchain | null {
  const tsc = resolve('node_modules/typescript/bin/tsc');
  const version = versionOf(process.execPath, [tsc, '--version']);
  if (version === null) return null;
  return {
    version: `${version} on Node ${process.versions.node}, compiled with target ES2020, strict`,
    run: ({ modules, cases }) =>
      inFreshFolder((folder) => {
        for (const entry of modules) write(folder, `${entry.id}.ts`, entry.source);
        write(folder, 'package.json', '{"type":"module"}');
        write(
          folder,
          'tsconfig.json',
          JSON.stringify({
            compilerOptions: {
              target: 'ES2020',
              lib: ['ES2020'],
              module: 'ES2020',
              moduleResolution: 'bundler',
              strict: true,
              noUnusedLocals: true,
              noImplicitReturns: true,
              exactOptionalPropertyTypes: true,
              types: [],
              outDir: 'out',
              rootDir: '.',
            },
            files: modules.map((entry) => `${entry.id}.ts`),
          }),
        );
        exec(process.execPath, [tsc, '-p', 'tsconfig.json'], folder);
        write(folder, 'cases.txt', cases);
        const first = modules[0]?.id ?? '';
        write(
          folder,
          'driver.mjs',
          [
            "import { readFileSync } from 'node:fs';",
            ...modules.map((m) => `import { calculatePrice as ${m.id} } from './out/${m.id}.js';`),
            "const rows = readFileSync('cases.txt', 'utf8').trim().split('\\n').map((line) => line.split(' '));",
            `for (const [id, price] of [${modules.map((m) => `['${m.id}', ${m.id}]`).join(', ')}]) {`,
            '  const out = rows.map(([a, m, r, w]) => {',
            "    try { return String(price(Number(a), m, r, w === '1')); } catch (error) { return `E:${error.name}`; }",
            '  });',
            "  console.log(`prices\\t${id}\\t${out.join(',')}`);",
            '}',
            'const probe = (name, call) => {',
            '  try { console.log(`probe\\t${name}\\tACCEPT:${call()}`); }',
            '  catch (error) { console.log(`probe\\t${name}\\tREJECT:${error.name}`); }',
            '};',
            ...TYPESCRIPT_PROBES.map(([name, args]) => `probe('${name}', () => ${first}(${args}));`),
            '',
          ].join('\n'),
        );
        return parse(exec(process.execPath, ['driver.mjs'], folder));
      }),
  };
}

// ---- Python ------------------------------------------------------------------------------------

export const PYTHON_PROBES: readonly (readonly [string, string, string])[] = [
  ['zero', '0, "gold", "domestic", True', 'ValueError'],
  ['below-minimum', '99, "gold", "domestic", True', 'ValueError'],
  ['above-maximum', '50_100, "gold", "domestic", True', 'ValueError'],
  ['between-dollars', '150, "gold", "domestic", True', 'ValueError'],
  ['negative', '-100, "gold", "domestic", True', 'ValueError'],
  ['huge', '10**30, "gold", "domestic", True', 'ValueError'],
  ['amount-true', 'True, "gold", "domestic", True', 'TypeError'],
  ['amount-false', 'False, "gold", "domestic", True', 'TypeError'],
  ['amount-float', '100.0, "gold", "domestic", True', 'TypeError'],
  ['fraction', '100.5, "gold", "domestic", True', 'TypeError'],
  ['not-a-number', 'float("nan"), "gold", "domestic", True', 'TypeError'],
  ['amount-text', '"100", "gold", "domestic", True', 'TypeError'],
  ['amount-null', 'None, "gold", "domestic", True', 'TypeError'],
  ['membership-case', '100, "Gold", "domestic", True', 'ValueError'],
  ['membership-empty', '100, "", "domestic", True', 'ValueError'],
  ['membership-unknown', '100, "vip", "domestic", True', 'ValueError'],
  ['membership-null', '100, None, "domestic", True', 'ValueError'],
  ['membership-number', '100, 1, "domestic", True', 'ValueError'],
  ['region-unknown', '100, "gold", "overseas", True', 'ValueError'],
  ['region-null', '100, "gold", None, True', 'ValueError'],
  ['weekend-number', '100, "gold", "domestic", 0', 'TypeError'],
  ['weekend-one', '100, "gold", "domestic", 1', 'TypeError'],
  ['weekend-text', '100, "gold", "domestic", "true"', 'TypeError'],
  ['weekend-null', '100, "gold", "domestic", None', 'TypeError'],
];

function pythonToolchain(): Toolchain | null {
  // `python3` on Windows can be a Store shortcut that only prints advice, so each is asked.
  const candidates = [process.env['RZ_PYTHON'], 'python3', 'python'].filter((name) => name !== undefined);
  for (const command of candidates) {
    const version = versionOf(command, ['-I', '-c', 'import sys; print(sys.version_info >= (3, 10), sys.version.split()[0])']);
    if (version === null || !version.startsWith('True ')) continue;
    return {
      version: `Python ${version.slice('True '.length)}`,
      command,
      run: ({ modules, cases }) =>
        inFreshFolder((folder) => {
          for (const entry of modules) write(folder, `${entry.id}.py`, entry.source);
          write(folder, 'cases.txt', cases);
          const first = modules[0]?.id ?? '';
          write(
            folder,
            'driver.py',
            [
              'import importlib, os, sys',
              'here = os.path.dirname(os.path.abspath(__file__))',
              'sys.path.insert(0, here)',
              'rows = [line.split(" ") for line in open(os.path.join(here, "cases.txt")).read().split("\\n") if line]',
              `ids = [${modules.map((m) => `"${m.id}"`).join(', ')}]`,
              'def run(price, a, m, r, w):',
              '    try:',
              '        value = price(int(a), m, r, w == "1")',
              '        return str(value) if type(value) is int else "E:NotAnInt"',
              '    except Exception as error:',
              '        return "E:" + type(error).__name__',
              'for name in ids:',
              '    price = importlib.import_module(name).calculate_price',
              '    print("prices\\t" + name + "\\t" + ",".join(run(price, *row) for row in rows))',
              `first = importlib.import_module("${first}").calculate_price`,
              'def probe(name, call):',
              '    try:',
              '        print("probe\\t" + name + "\\tACCEPT:" + str(call()))',
              '    except Exception as error:',
              '        print("probe\\t" + name + "\\tREJECT:" + type(error).__name__)',
              ...PYTHON_PROBES.map(([name, args]) => `probe("${name}", lambda: first(${args}))`),
              '',
            ].join('\n'),
          );
          // -I: no user site, no environment influence. -W error: any warning fails.
          return parse(exec(command, ['-I', '-B', '-W', 'error', 'driver.py'], folder));
        }),
    };
  }
  return null;
}

/** Opens an archive with Python's own zipfile module, which checks every checksum. */
export function unzipWithPython(command: string, bytes: Uint8Array): Record<string, string> {
  return inFreshFolder((folder) => {
    writeFileSync(join(folder, 'bundle.zip'), bytes);
    const script = [
      'import json, zipfile',
      'archive = zipfile.ZipFile("bundle.zip")',
      'assert archive.testzip() is None',
      'print(json.dumps({name: archive.read(name).decode("utf-8") for name in archive.namelist()}))',
    ].join('\n');
    return JSON.parse(exec(command, ['-I', '-c', script], folder)) as Record<string, string>;
  });
}

// ---- C# ----------------------------------------------------------------------------------------

const LONG_ARGUMENT = 'Membership.Gold, Region.Domestic, true';

export const CSHARP_PROBES: readonly (readonly [string, string, string])[] = [
  ['zero', `0L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['below-minimum', `99L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['above-maximum', `50100L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['between-dollars', `150L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['negative', `-100L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['wraps-32-bits', `4294967396L, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['smallest-long', `long.MinValue, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['largest-long', `long.MaxValue, ${LONG_ARGUMENT}`, 'ArgumentOutOfRangeException'],
  ['membership-undefined', '100L, (Membership)2, Region.Domestic, true', 'ArgumentOutOfRangeException'],
  ['membership-negative', '100L, (Membership)(-1), Region.Domestic, true', 'ArgumentOutOfRangeException'],
  ['region-undefined', '100L, Membership.Gold, (Region)2, true', 'ArgumentOutOfRangeException'],
  ['region-negative', '100L, Membership.Gold, (Region)(-1), true', 'ArgumentOutOfRangeException'],
];

export interface DotnetSdk {
  readonly version: string;
  readonly command: string;
  readonly quiet: Readonly<Record<string, string>>;
  readonly project: (kind: 'Exe' | 'Library') => string;
  readonly build: (folder: string) => void;
}

/** The .NET SDK that compiles generated C#, offline, or null when none is usable. */
export function dotnetSdk(): DotnetSdk | null {
  const installed = join(process.env['ProgramFiles'] ?? 'C:/Program Files', 'dotnet', 'dotnet.exe');
  const command = process.platform === 'win32' && existsSync(installed) ? installed : 'dotnet';
  const sdks = versionOf(command, ['--list-sdks']);
  const usable = sdks?.split('\n').map((line) => line.split(' ')[0] ?? '').filter((v) => Number(v.split('.')[0]) >= 8) ?? [];
  if (usable.length === 0) return null;
  const quiet = {
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_NOLOGO: '1',
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
    DOTNET_CLI_UI_LANGUAGE: 'en',
  };
  const project = (kind: 'Exe' | 'Library') =>
    [
      '<Project Sdk="Microsoft.NET.Sdk">',
      '  <PropertyGroup>',
      `    <OutputType>${kind}</OutputType>`,
      '    <TargetFramework>net8.0</TargetFramework>',
      '    <LangVersion>12</LangVersion>',
      '    <Nullable>enable</Nullable>',
      '    <ImplicitUsings>disable</ImplicitUsings>',
      '    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>',
      '    <AssemblyName>Harness</AssemblyName>',
      '  </PropertyGroup>',
      '</Project>',
      '',
    ].join('\n');
  // No package source: the build must need nothing but the SDK.
  const offline = '<?xml version="1.0"?>\n<configuration><packageSources><clear /></packageSources></configuration>\n';
  // Where several SDKs are installed, .NET 8, the oldest version claimed, does the compiling.
  const oldest = usable.find((version) => version.startsWith('8.'));
  const build = (folder: string) => {
    write(folder, 'nuget.config', offline);
    if (oldest) write(folder, 'global.json', JSON.stringify({ sdk: { version: oldest, rollForward: 'disable' } }));
    exec(command, ['build', '-c', 'Release', '-o', 'out', '--nologo', '-nodeReuse:false', '-p:UseSharedCompilation=false'], folder, quiet);
  };
  return {
    version: `.NET SDK ${oldest ?? usable.at(-1)}, targeting net8.0, C# 12, warnings as errors`,
    command,
    quiet,
    project,
    build,
  };
}

function csharpToolchain(): Toolchain | null {
  const sdk = dotnetSdk();
  if (sdk === null) return null;
  const { command, quiet, project, build } = sdk;
  return {
    version: sdk.version,
    run: ({ modules, cases }) => {
      // The first file exactly as downloaded, alone, as a library.
      inFreshFolder((folder) => {
        write(folder, LANGUAGE_INFO.csharp.filename, modules[0]?.source ?? '');
        write(folder, 'Standalone.csproj', project('Library'));
        build(folder);
      });
      return inFreshFolder((folder) => {
        for (const entry of modules) {
          // Only the namespace line changes, so that many files can share one assembly.
          write(folder, `${entry.id}.cs`, replaceOnce(entry.source, 'namespace RuleZeroPricing;', `namespace RuleZeroPricing.${entry.id.toUpperCase()};`));
        }
        const first = (modules[0]?.id ?? '').toUpperCase();
        write(
          folder,
          'Driver.cs',
          [
            'using System;',
            'using System.IO;',
            'using System.Linq;',
            ...modules.map((m) => `using Alias_${m.id} = RuleZeroPricing.${m.id.toUpperCase()};`),
            'internal static class Driver',
            '{',
            '    private static string Safe(Func<long> call)',
            '    {',
            '        try { return call().ToString(System.Globalization.CultureInfo.InvariantCulture); }',
            '        catch (Exception error) { return "E:" + error.GetType().Name; }',
            '    }',
            '    private static void Probe(string name, Func<long> call)',
            '    {',
            '        try { Console.WriteLine("probe\\t" + name + "\\tACCEPT:" + call()); }',
            '        catch (Exception error) { Console.WriteLine("probe\\t" + name + "\\tREJECT:" + error.GetType().Name); }',
            '    }',
            '    private static bool Known(string value, string yes, string no) =>',
            '        value == yes || (value == no ? false : throw new InvalidDataException(value));',
            '    private static void Main()',
            '    {',
            '        var rows = File.ReadAllLines("cases.txt").Where(line => line.Length > 0).Select(line => line.Split(\' \')).ToArray();',
            ...modules.map(
              (m) =>
                `        Console.WriteLine("prices\\t${m.id}\\t" + string.Join(",", rows.Select(c => Safe(() => Alias_${m.id}.PricingRules.CalculatePrice(long.Parse(c[0]), ` +
                `Known(c[1], "gold", "standard") ? Alias_${m.id}.Membership.Gold : Alias_${m.id}.Membership.Standard, ` +
                `Known(c[2], "international", "domestic") ? Alias_${m.id}.Region.International : Alias_${m.id}.Region.Domestic, c[3] == "1")))));`,
            ),
            ...CSHARP_PROBES.map(([name, args]) => {
              const typed = args
                .replaceAll('Membership', `RuleZeroPricing.${first}.Membership`)
                .replaceAll('Region.', `RuleZeroPricing.${first}.Region.`)
                .replaceAll('(Region)', `(RuleZeroPricing.${first}.Region)`);
              return `        Probe("${name}", () => RuleZeroPricing.${first}.PricingRules.CalculatePrice(${typed}));`;
            }),
            '    }',
            '}',
            '',
          ].join('\n'),
        );
        write(folder, 'Harness.csproj', project('Exe'));
        write(folder, 'cases.txt', cases);
        build(folder);
        return parse(exec(command, [join('out', 'Harness.dll')], folder, quiet));
      });
    },
  };
}

// ---- Java --------------------------------------------------------------------------------------

const REST = 'M.Membership.GOLD, M.Region.DOMESTIC, true';

export const JAVA_PROBES: readonly (readonly [string, string, string])[] = [
  ['zero', `0L, ${REST}`, 'IllegalArgumentException'],
  ['below-minimum', `99L, ${REST}`, 'IllegalArgumentException'],
  ['above-maximum', `50100L, ${REST}`, 'IllegalArgumentException'],
  ['between-dollars', `150L, ${REST}`, 'IllegalArgumentException'],
  ['negative', `-100L, ${REST}`, 'IllegalArgumentException'],
  ['wraps-32-bits', `4294967396L, ${REST}`, 'IllegalArgumentException'],
  ['smallest-long', `Long.MIN_VALUE, ${REST}`, 'IllegalArgumentException'],
  ['largest-long', `Long.MAX_VALUE, ${REST}`, 'IllegalArgumentException'],
  ['membership-null', '100L, null, M.Region.DOMESTIC, true', 'IllegalArgumentException'],
  ['region-null', '100L, M.Membership.GOLD, null, true', 'IllegalArgumentException'],
];

/** The folder holding `javac`, from an explicit setting, the PATH or the usual install place. */
export function javaBin(): string | null {
  const homes = [process.env['RZ_JAVA_HOME'], process.env['JAVA_HOME_17_X64'], process.env['JAVA_HOME']];
  const onPath = (process.env['PATH'] ?? '').split(delimiter);
  const adoptium = join(process.env['ProgramFiles'] ?? 'C:/Program Files', 'Eclipse Adoptium');
  const installed = existsSync(adoptium)
    ? readdirSync(adoptium)
        .filter((name) => name.startsWith('jdk-17'))
        .map((name) => join(adoptium, name, 'bin'))
    : [];
  const folders = [...homes.filter(Boolean).map((home) => join(home ?? '', 'bin')), ...installed, ...onPath];
  return folders.find((folder) => folder !== '' && existsSync(join(folder, `javac${EXE}`))) ?? null;
}

function javaToolchain(): Toolchain | null {
  const bin = javaBin();
  if (bin === null) return null;
  const javac = join(bin, `javac${EXE}`);
  const java = join(bin, `java${EXE}`);
  const version = versionOf(javac, ['-version']);
  if (version === null || Number(/javac (\d+)/.exec(version)?.[1] ?? 0) < 17) return null;
  const flags = ['--release', '17', '-Xlint:all', '-Werror', '-encoding', 'UTF-8', '-d', 'out'];
  return {
    version: `${version}, --release 17, all lint warnings as errors`,
    run: ({ modules, cases }) => {
      // The first file exactly as downloaded, alone.
      inFreshFolder((folder) => {
        write(folder, LANGUAGE_INFO.java.filename, modules[0]?.source ?? '');
        exec(javac, [...flags, LANGUAGE_INFO.java.filename], folder);
      });
      return inFreshFolder((folder) => {
        const files: string[] = [];
        for (const entry of modules) {
          mkdirSync(join(folder, entry.id));
          // Only a package line is added in front, so that many files can share one class path.
          write(folder, join(entry.id, LANGUAGE_INFO.java.filename), `package ${entry.id};\n\n${entry.source}`);
          files.push(`${entry.id}/${LANGUAGE_INFO.java.filename}`);
        }
        const first = `${modules[0]?.id ?? ''}.PricingRules`;
        write(
          folder,
          'Driver.java',
          [
            'import java.nio.file.*;',
            'import java.util.*;',
            'import java.util.function.*;',
            'public final class Driver {',
            '    interface Price { long of(long amount, boolean gold, boolean international, boolean weekend); }',
            '    static boolean known(String value, String yes, String no) {',
            '        if (value.equals(yes)) return true;',
            '        if (value.equals(no)) return false;',
            '        throw new IllegalStateException(value);',
            '    }',
            '    static void run(String id, List<String[]> rows, Price price) {',
            '        StringJoiner out = new StringJoiner(",");',
            '        for (String[] c : rows) {',
            '            boolean gold = known(c[1], "gold", "standard");',
            '            boolean international = known(c[2], "international", "domestic");',
            '            try { out.add(Long.toString(price.of(Long.parseLong(c[0]), gold, international, c[3].equals("1")))); }',
            '            catch (RuntimeException error) { out.add("E:" + error.getClass().getSimpleName()); }',
            '        }',
            '        System.out.println("prices\\t" + id + "\\t" + out);',
            '    }',
            '    static void probe(String name, LongSupplier call) {',
            '        try { System.out.println("probe\\t" + name + "\\tACCEPT:" + call.getAsLong()); }',
            '        catch (RuntimeException error) { System.out.println("probe\\t" + name + "\\tREJECT:" + error.getClass().getSimpleName()); }',
            '    }',
            // One method per module keeps every method far below the JVM's size limit.
            ...modules.map(
              (m) =>
                `    static void ${m.id}(List<String[]> rows) { run("${m.id}", rows, (a, g, i, w) -> ${m.id}.PricingRules.calculatePrice(a, ` +
                `g ? ${m.id}.PricingRules.Membership.GOLD : ${m.id}.PricingRules.Membership.STANDARD, ` +
                `i ? ${m.id}.PricingRules.Region.INTERNATIONAL : ${m.id}.PricingRules.Region.DOMESTIC, w)); }`,
            ),
            '    public static void main(String[] args) throws Exception {',
            '        List<String[]> rows = Files.readAllLines(Path.of("cases.txt")).stream().filter(l -> !l.isEmpty()).map(l -> l.split(" ")).toList();',
            ...modules.map((m) => `        ${m.id}(rows);`),
            ...JAVA_PROBES.map(
              ([name, args]) => `        probe("${name}", () -> ${first}.calculatePrice(${args.replaceAll('M.', `${first}.`)}));`,
            ),
            '    }',
            '}',
            '',
          ].join('\n'),
        );
        write(folder, 'cases.txt', cases);
        exec(javac, [...flags, 'Driver.java', ...files], folder);
        return parse(exec(java, ['-cp', 'out', 'Driver'], folder));
      });
    },
  };
}

export const TOOLCHAINS: Readonly<Record<Language, () => Toolchain | null>> = {
  csharp: csharpToolchain,
  typescript: typescriptToolchain,
  python: pythonToolchain,
  java: javaToolchain,
};

export const PROBES: Readonly<Record<Language, readonly (readonly [string, string, string])[]>> = {
  csharp: CSHARP_PROBES,
  typescript: TYPESCRIPT_PROBES,
  python: PYTHON_PROBES,
  java: JAVA_PROBES,
};
