// Which Rossum Agent ("Mr. Fabry") a DEVELOPER build talks to. `npm run build:dev` defines
// __DEV_AGENT__ as true (build.js `buildFlags`); the Web Store build defines it as false, and
// minification then drops everything inside the `if (__DEV_AGENT__)` blocks below — the URLs
// and the storage key included (asserted on the real entry points by
// tests/dev-agent-bundle.test.ts). Spec: 2026-12-12-dev-agent-switch-design.md.
//
// The agent URL is built here by construction, never typed in: the agent receives the user's
// Rossum token, so even a dev build can only send it to the org's own agent, a local mr-fabry or
// an mr-fabry review app.

/** The choice the popup stores; anything that is not exactly this shape means production. */
export type DevAgentChoice = { kind: 'prod' | 'local' | 'review'; mr?: number };

export const DEV_AGENT_BUILD: boolean = __DEV_AGENT__;

// Empty outside a dev build, so even a reference that survives minification (esbuild does not
// inline DEV_AGENT_BUILD across modules) carries no dev string into the Web Store build.
export const DEV_AGENT_KEY: string = __DEV_AGENT__ ? 'fabryDevAgent' : '';

function reviewMr(choice: any): number | null {
  const mr = choice?.mr;
  return typeof mr === 'number' && Number.isInteger(mr) && mr > 0 ? mr : null;
}

/** The agent API base for a stored choice, or null for the production agent. `choice` is
 *  whatever storage holds — untyped on purpose, since an old or hand-edited value must not throw. */
export function devAgentBase(choice: unknown): string | null {
  if (__DEV_AGENT__) {
    const c = choice as any;
    if (c?.kind === 'local') return 'http://localhost:4111/api/v1';
    if (c?.kind === 'review') {
      const mr = reviewMr(c);
      if (mr !== null) return `https://review-pat-mr-fabry-${mr}.review.r8.lol/api/v1`;
    }
  }
  return null;
}

/** The Console chip's label for a choice ('local', 'MR 123'), or null when it is production. */
export function devAgentLabel(choice: unknown): string | null {
  if (__DEV_AGENT__) {
    if (devAgentBase(choice) === null) return null;
    const c = choice as any;
    return c.kind === 'local' ? 'local' : `MR ${reviewMr(c)}`;
  }
  return null;
}
