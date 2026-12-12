import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { join } from 'path';

// The Web Store build must carry NO dev-agent code: no picker, no dev agent URL, no storage key
// (spec 2026-12-12-dev-agent-switch-design.md). build.js defines __DEV_AGENT__ as false for it, and
// this bundles the REAL entry points that import src/agent/devAgent.ts, exactly as build.js does
// (minified, iife), once per flag value. A dev string written outside an `if (__DEV_AGENT__)`
// block survives minification and fails the `false` case.
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const { buildFlags } = require('../build.js') as {
  buildFlags: (argv: string[]) => { define: Record<string, string> };
};

// The URLs and the key, AND the dev UI's fingerprints (its copy and data- hooks): esbuild inlines
// a constant imported from another module only after tree-shaking, so `IMPORTED_FALSE && <X />`
// leaves X's whole body in the bundle — unreachable, but shipped. Only the define itself is
// folded early enough to drop it.
const DEV_STRINGS = [
  'localhost:4111',
  'review-pat-mr-fabry',
  'fabryDevAgent',
  'data-dev-agent',
  'DEV AGENT',
  'Fabry agent (dev build)',
  'Applies when the Console reloads',
];

async function bundled(argv: string[]): Promise<string> {
  const res = await esbuild.build({
    entryPoints: { 'console/app': 'src/console/index.tsx', 'popup/popup': 'src/popup/popup.tsx' },
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    outdir: join(tmpdir(), 'dev-agent-bundle-test'),
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    logLevel: 'silent',
    define: buildFlags(argv).define,
  });
  return res.outputFiles
    .filter((f: { path: string }) => f.path.endsWith('.js'))
    .map((f: { text: string }) => f.text)
    .join('\n');
}

describe('dev agent build boundary', () => {
  it('the Web Store build ships none of it', { timeout: 60_000 }, async () => {
    const js = await bundled(['node', 'build.js']);
    // includes() rather than toContain(): a failure must not print a megabyte of bundle.
    for (const s of DEV_STRINGS) expect(js.includes(s), s).toBe(false);
  });

  it('a --dev build ships all of it', { timeout: 60_000 }, async () => {
    const js = await bundled(['node', 'build.js', '--dev']);
    for (const s of DEV_STRINGS) expect(js.includes(s), s).toBe(true);
  });
});
