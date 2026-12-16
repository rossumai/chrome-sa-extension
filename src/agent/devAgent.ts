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

// Gate dev-only code on `__DEV_AGENT__` itself at each use site, never on a constant exported from
// here: esbuild inlines an imported constant only AFTER tree-shaking, so `IMPORTED_FALSE && <X />`
// still ships X's whole body (unreachable). The define is folded early enough to drop it.
//
// Empty outside a dev build, so a reference that does survive carries no dev string.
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

/** The parts of chrome.action that markDevBuild uses. */
type BadgeAction = Pick<typeof chrome.action, 'setBadgeText' | 'setBadgeBackgroundColor'>;

/** A developer build's orange DEV badge on the toolbar icon, so it is never mistaken for the
 *  Web Store install. The worker calls it on every wake; a no-op in the Web Store build. */
export function markDevBuild(action: BadgeAction | undefined): void {
  if (__DEV_AGENT__ && action) {
    action.setBadgeText({ text: 'DEV' });
    action.setBadgeBackgroundColor({ color: '#d97706' });
  }
}
