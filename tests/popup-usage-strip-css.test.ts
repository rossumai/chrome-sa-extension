import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// jsdom has no layout, so the component tests cannot see a missing layout rule.
// This one was deleted by accident on 2026-08-19 while removing a neighbouring
// block, and all 3388 tests stayed green while the strip's link sat flush
// against "No thanks" instead of at the far right. Reading the stylesheet as
// text is crude, but it is the only thing in this suite that can catch it.
const css = readFileSync(join(process.cwd(), 'src/popup/components/UsageStrip.module.css'), 'utf8');

function block(selector: any) {
  const i = css.indexOf(`\n${selector} {`);
  if (i === -1) throw new Error(`missing CSS block: ${selector}`);
  return css.slice(i, css.indexOf('\n}', i));
}

describe('usage strip layout rules survive edits', () => {
  it('the action row is a flex row', () => {
    const b = block('.usageStripActions');
    expect(b).toMatch(/display:\s*flex/);
    expect(b).toMatch(/align-items:\s*center/);
    expect(b).toMatch(/gap:/);
  });

  it('the action row wraps, so a re-ask fits at 380px', () => {
    expect(block('.usageStripActions')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('the "Everything sent" link is pushed to the right edge of the caption row', () => {
    // Inert unless the caption row is a flex container, which is why both are
    // asserted together rather than in isolation.
    expect(block('.receiptCap')).toMatch(/display:\s*flex/);
    expect(block('.receiptLink')).toMatch(/margin-left:\s*auto/);
  });

  it("the strip never shrinks in the popup's height-capped column", () => {
    // #app is a max-height flex column; with overflow: hidden (for the top bar) a
    // shrinkable strip was squeezed and its receipt and buttons clipped (2026-12-30).
    expect(block('.usageStrip')).toMatch(/flex:\s*none/);
  });

  it('colours the receipt values and the shield', () => {
    expect(block('.receiptRows dd')).toMatch(/color:\s*var\(--usage-str\)/);
    expect(block('.shield')).toMatch(/color:\s*var\(--usage-ok\)/);
  });

  it('the wide popup lays the receipt beside the message', () => {
    expect(css).toMatch(
      /:global\(body\.popup-wide\) \.usageStrip:not\(\.isThanks\),\n\.isWide \{[^}]*grid-template-columns/,
    );
  });

  it('the strip itself is still a card-like block in flow, not an overlay', () => {
    const b = block('.usageStrip');
    expect(b).not.toMatch(/position:\s*(fixed|absolute)/);
    expect(block('.usageStrip::before')).toMatch(/linear-gradient/);
  });
});
