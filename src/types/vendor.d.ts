// Ambient declarations. Every runtime dependency in package.json ships its own types; `three`
// and `d3-force-3d` were declared `any` here until the Galaxy app that used them was retired
// (2026-12-30). See the Dependencies section of CLAUDE.md before adding an entry.

// CSS Modules. esbuild turns `import css from './X.module.css'` into an object of
// generated class names; only components import these, so .js -> .ts never needed it.
// Values are strings and the key set is whatever the stylesheet declares, which is why
// this is an index signature rather than a per-file generated type: a build step that
// emitted exact keys would have to run before tsc, and the payoff (catching a typo'd
// class name) is already covered by tests/css-class-collision-boundary.test.js reading
// the BUILT stylesheet.
declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}
