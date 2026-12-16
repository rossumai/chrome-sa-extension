import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// The Web Store build must carry NO dev-agent code: no picker, no chip, no dev agent URL, no
// storage key, no localhost permission (spec 2026-12-12-dev-agent-switch-design.md). It is checked
// on what actually ships — dist/ from `npm run build`, as tests/usage-boundary.test.ts does — and
// not by bundling the Console inside the test: two in-test bundles of it starved the other test
// workers enough to fire their timers after teardown ("document is not defined", measured
// 2026-12-12 in about half of the full runs).
//
// The strings are the URLs and the key AND the dev UI's fingerprints (its copy and data- hooks):
// esbuild inlines a constant imported from another module only after tree-shaking, so
// `IMPORTED_FALSE && <X />` leaves X's whole body in the bundle — unreachable, but shipped. Only
// the __DEV_AGENT__ define itself is folded early enough to drop it.
const ROOT = process.cwd();
const DEV_STRINGS = [
  'localhost:4111',
  'review-pat-mr-fabry',
  'fabryDevAgent',
  'data-dev-agent',
  'DEV AGENT',
  'Fabry agent (dev build)',
  'Applies when the Console reloads',
  // The toolbar badge (markDevBuild, called by the worker) and the manifest name suffix.
  'setBadgeText',
  '(dev)',
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(js|json|html)$/.test(name)) out.push(p);
  }
  return out;
}

describe('dev agent build boundary', () => {
  it('the Web Store build (dist/ from `npm run build`) ships none of it', () => {
    const dist = join(ROOT, 'dist');
    if (!existsSync(join(dist, 'manifest.json'))) {
      throw new Error('run `npm run build` before this test — it inspects dist/');
    }
    if (readFileSync(join(dist, 'manifest.json'), 'utf8').includes('localhost:4111')) {
      throw new Error(
        'dist/ is a developer build (`npm run build:dev`) — run `npm run build` before this test',
      );
    }
    const shipped = walk(dist).map((p) => [p.slice(ROOT.length + 1), readFileSync(p, 'utf8')]);
    // A list of offenders rather than toContain(): a failure must not print a megabyte of bundle.
    const offenders = DEV_STRINGS.flatMap((s) =>
      shipped.filter(([, text]) => text.includes(s)).map(([file]) => `${s} in ${file}`),
    );
    expect(offenders).toEqual([]);
  });

  it('a --dev build of the picker and the rail ships all of it', { timeout: 30_000 }, async () => {
    // The positive control: without it, a renamed string would make the check above pass blind.
    // It bundles only the two components and the module, not the whole Console (see the header).
    const require = createRequire(import.meta.url);
    const esbuild = require('esbuild');
    const { buildFlags } = require('../build.js') as {
      buildFlags: (argv: string[]) => { define: Record<string, string> };
    };
    const res = await esbuild.build({
      stdin: {
        contents: [
          "import Row from './src/popup/components/DevAgentRow.tsx';",
          "import Rail from './src/console/components/Rail.tsx';",
          "import { devAgentBase, DEV_AGENT_KEY, markDevBuild } from './src/agent/devAgent.ts';",
          '(window as any).keep = [Row, Rail, devAgentBase, DEV_AGENT_KEY, markDevBuild];',
        ].join('\n'),
        resolveDir: ROOT,
        loader: 'tsx',
      },
      bundle: true,
      minify: true,
      write: false,
      format: 'iife',
      outdir: join(tmpdir(), 'dev-agent-bundle-test'),
      jsxFactory: 'h',
      jsxFragment: 'Fragment',
      logLevel: 'silent',
      define: buildFlags(['node', 'build.js', '--dev']).define,
    });
    const js = res.outputFiles
      .filter((f: { path: string }) => f.path.endsWith('.js'))
      .map((f: { text: string }) => f.text)
      .join('\n');
    // '(dev)' is the manifest name suffix, which build.js writes, not code: checked on buildFlags.
    expect(DEV_STRINGS.filter((s) => s !== '(dev)' && !js.includes(s))).toEqual([]);
    expect(buildFlags(['node', 'build.js', '--dev'])).toMatchObject({ nameSuffix: ' (dev)' });
  });
});
