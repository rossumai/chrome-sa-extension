// @vitest-environment jsdom
//
// The usage-data ask: a short note that opens with the question,
// says why, and shows exactly what one event would send. Non-blocking, in flow, and on screen
// until answered. Spec: docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md.
import { describe, it, expect, beforeEach } from 'vitest';
import { h, render } from 'preact';
import UsageStrip, {
  UsageFooterButton,
  stripVisible,
} from '../src/popup/components/UsageStrip.jsx';
import usCss from '../src/popup/components/UsageStrip.module.css';

let root: any;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = document.getElementById('root');
});

const noop = () => {};
const show: any = (props = {}) =>
  render(
    <UsageStrip
      consent={null}
      reviewing={false}
      event="you opened this popup"
      version="641d48e"
      onAnswer={noop}
      {...props}
    />,
    root,
  );
const btn = (id: string) => root.querySelector(`[data-testid="${id}"]`);

describe('UsageStrip — the first ask', () => {
  it('blocks nothing: no overlay, no scrim, no dialog semantics', () => {
    show();
    expect(root.querySelector(`.${usCss.usageStrip}`)).not.toBeNull();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector('[aria-modal]')).toBeNull();
  });

  it('opens with the question and says why', () => {
    show();
    const text: string = root.textContent;
    expect(root.querySelector('#usage-strip-lead').textContent).toBe(
      'Will you share which features you use?',
    );
    // No header above the question: the note opens with it, and is signed at the end.
    expect(root.querySelector(`.${usCss.message}`).firstElementChild.className).toBe(
      usCss.usageStripText,
    );
    expect(text).toMatch(/Good (morning|afternoon|evening)!/);
    expect(text).toContain(
      'We shape this extension around how people actually use it, so your use helps decide what we build next and what we retire.',
    );
    expect(text).toContain('It takes one click, and you can turn it off any time.');
  });

  it('claims nothing that can stop being true', () => {
    show();
    expect(root.textContent).not.toMatch(/free|Galaxy|last week|plugin|telemetry/i);
  });

  it('shows exactly what one event sends: the action just taken, the version, a random number', () => {
    show();
    const receipt = root.querySelector(`.${usCss.receipt}`);
    expect(receipt.textContent).toContain('you opened this popup');
    expect(receipt.textContent).toContain('641d48e');
    expect(receipt.textContent).toContain('a random number');
    expect(receipt.textContent).toContain('Never your documents, customer data or org.');
    const link = receipt.querySelector('a');
    expect(link.textContent.trim()).toBe('Everything sent ›');
    expect(link.getAttribute('href')).toMatch(/PRIVACY\.md$/);
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('offers two answers, "Not now" and no "Don\'t ask again"', () => {
    const answers: any[] = [];
    show({ onAnswer: (v: any) => answers.push(v) });
    expect(btn('usage-strip-accept').textContent.trim()).toBe('Yes, share usage data');
    expect(btn('usage-strip-decline').textContent.trim()).toBe('Not now');
    expect(btn('usage-strip-never')).toBeNull();
    btn('usage-strip-accept').click();
    btn('usage-strip-decline').click();
    expect(answers).toEqual(['yes', 'notNow']);
  });

  it('is unsigned: no picture, no name, the buttons right under the message', () => {
    show();
    const text = root.querySelector(`.${usCss.usageStripText}`);
    expect(text.nextElementSibling.className).toBe(usCss.usageStripActions);
    expect(root.textContent).not.toMatch(/Martin|Maintainer|MZ/);
    // Only the icons are hidden: the heart, the eye and the shield.
    expect(root.querySelectorAll('[aria-hidden="true"]').length).toBe(3);
  });

  it('puts a decorative heart on the yes button, hidden from screen readers', () => {
    show();
    const heart = btn('usage-strip-accept').querySelector('svg');
    expect(heart.getAttribute('aria-hidden')).toBe('true');
    expect(heart.querySelector('path')).not.toBeNull();
  });

  it('marks the receipt with an eye and the never-line with a shield, both decorative', () => {
    show();
    for (const sel of [
      `.${usCss.receiptCap} svg.${usCss.eye}`,
      `.${usCss.receiptNever} svg.${usCss.shield}`,
    ]) {
      expect(root.querySelector(sel).getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('ends the thank-you with a check mark, on one row even in the wide layout', () => {
    show({ justShared: true, wide: true });
    const section = root.querySelector('section');
    expect(section.className).not.toContain(usCss.isWide);
    const mark = root.querySelector(`.${usCss.thanksMark}`);
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.querySelector('svg')).not.toBeNull();
  });

  it('says thank you without a picture either', () => {
    show({ justShared: true });
    expect(root.textContent).toContain('Thank you. That helps a lot.');
    expect(root.textContent).not.toContain('MZ');
  });

  it('has no dismiss control at all — every button is a real answer', () => {
    show();
    expect(root.querySelector('[aria-label="Close"]')).toBeNull();
  });

  it('renders nothing once answered, either way', () => {
    for (const consent of [true, false]) {
      show({ consent });
      expect(root.textContent).toBe('');
    }
  });

  it('renders nothing while storage is unresolved, so it cannot flash', () => {
    show({ consent: undefined });
    expect(root.querySelector(`.${usCss.usageStrip}`)).toBeNull();
  });
});

describe('UsageStrip — the re-ask', () => {
  it('shows a due re-ask, with "Don\'t ask again"', () => {
    const answers: any[] = [];
    show({ consent: false, due: true, reask: true, onAnswer: (v: any) => answers.push(v) });
    expect(root.textContent).toContain('Prefer not to? "Don\'t ask again" hides this for good.');
    expect(root.textContent).not.toContain('It takes one click');
    btn('usage-strip-never').click();
    expect(answers).toEqual(['never']);
  });

  it('stays hidden when not due', () => {
    show({ consent: false, due: false, reask: true });
    expect(root.textContent).toBe('');
  });
});

describe('UsageStrip — after "Yes"', () => {
  it('says thank you once, and how to turn it off', () => {
    show({ consent: true, justShared: true });
    expect(root.textContent).toContain('Thank you. That helps a lot.');
    expect(root.textContent).toContain('You can turn it off any time from the footer.');
    expect(btn('usage-strip-accept')).toBeNull();
  });
});

describe('UsageStrip — reopened from the footer', () => {
  it('reopens for an answered user only when review is requested', () => {
    for (const consent of [true, false]) {
      show({ consent, reviewing: false });
      expect(root.querySelector(`.${usCss.usageStrip}`)).toBeNull();
      show({ consent, reviewing: true });
      expect(root.querySelector('#usage-strip-lead')).not.toBeNull();
    }
  });

  it('a sharing user can keep sharing or turn it off', () => {
    const answers: any[] = [];
    show({ consent: true, reviewing: true, onAnswer: (v: any) => answers.push(v) });
    expect(btn('usage-strip-accept').textContent.trim()).toBe('Keep sharing usage data');
    expect(btn('usage-strip-decline').textContent.trim()).toBe('Turn off');
    btn('usage-strip-decline').click();
    expect(answers).toEqual(['notNow']);
  });
});

describe('UsageStrip — wide layout (the Console)', () => {
  it('marks the note wide, so the receipt sits beside the message', () => {
    show({ wide: true });
    expect(root.querySelector(`.${usCss.usageStrip}`).classList.contains(usCss.isWide)).toBe(true);
  });
});

describe('stripVisible — answered, not merely shown', () => {
  it('asks while the question is unanswered', () => {
    expect(stripVisible({ consent: null })).toBe(true);
  });

  it('stops once either answer is given', () => {
    expect(stripVisible({ consent: true })).toBe(false);
    expect(stripVisible({ consent: false })).toBe(false);
  });

  it('stays hidden while storage is unresolved', () => {
    expect(stripVisible({ consent: undefined })).toBe(false);
    expect(stripVisible({})).toBe(false);
  });

  it('shows a due re-ask, an explicit review, and the thank-you', () => {
    expect(stripVisible({ consent: false, due: true })).toBe(true);
    expect(stripVisible({ consent: true, justShared: true })).toBe(true);
    for (const consent of [true, false, null]) {
      expect(stripVisible({ consent, reviewing: true })).toBe(true);
    }
  });
});

describe('UsageFooterButton', () => {
  it('shows the current state once answered', () => {
    render(<UsageFooterButton asked consent onToggle={noop} />, root);
    let btn: any = root.querySelector('[data-testid="usage-footer-button"]');
    expect(btn.textContent).toMatch(/Usage data on/);
    expect(btn.classList.contains(usCss.isOn)).toBe(true);

    render(<UsageFooterButton asked consent={false} onToggle={noop} />, root);
    btn = root.querySelector('[data-testid="usage-footer-button"]');
    expect(btn.textContent).toMatch(/Usage data off/);
    expect(btn.classList.contains(usCss.isOn)).toBe(false);
  });

  it('toggles the strip instead of silently flipping the setting', () => {
    // It reports the intent; App turns that into `setReviewingUsage(v => !v)`,
    // which is how a reader who changed nothing gets back out now that the strip
    // carries no close button of its own.
    let toggled = 0;
    render(
      <UsageFooterButton
        asked
        consent
        onToggle={() => {
          toggled += 1;
        }}
      />,
      root,
    );
    root.querySelector('[data-testid="usage-footer-button"]').click();
    root.querySelector('[data-testid="usage-footer-button"]').click();
    expect(toggled).toBe(2);
  });

  it('renders nothing before the ask has ever been shown', () => {
    for (const asked of [false, undefined]) {
      render(<UsageFooterButton asked={asked} consent={null} onToggle={noop} />, root);
      expect(root.querySelector('[data-testid="usage-footer-button"]')).toBeNull();
    }
  });

  it('says no more asks are coming after "Don\'t ask again"', () => {
    render(<UsageFooterButton asked consent={false} neverAsk onToggle={noop} />, root);
    const b: any = root.querySelector('[data-testid="usage-footer-button"]');
    expect(b.title).toBe(
      "Usage data is off and we won't ask again. Click to see what it does, or turn it on.",
    );
  });

  it('still renders when the ask was never answered — the only way back in', () => {
    render(<UsageFooterButton asked consent={null} onToggle={noop} />, root);
    const btn: any = root.querySelector('[data-testid="usage-footer-button"]');
    expect(btn).not.toBeNull();
    expect(btn.textContent).toMatch(/Usage data off/);
  });
});

describe('vocabulary is unified on "usage data"', () => {
  // Owner instruction 2026-08-03: one name for the feature in the UI.
  // "telemetry", "measure", "track" and "count" in any form are drift —
  // "telemetry" is excluded on purpose (see the note in UsageStrip.jsx).
  for (const [label, props] of [
    ['ask', {}],
    ['review', { consent: true, reviewing: true }],
  ]) {
    it(`uses no measuring/tracking/counting words in ${label} mode`, () => {
      show(props);
      const text: any = root.querySelector(`.${usCss.usageStrip}`).textContent;
      expect(text).not.toMatch(/\b(telemetr|measur|track|count)\w*\b/i);
      expect(text).toMatch(/usage data/i);
    });
  }

  it('names the feature the same way in the footer button', () => {
    render(<UsageFooterButton asked consent onToggle={noop} />, root);
    const btn: any = root.querySelector('[data-testid="usage-footer-button"]');
    expect(btn.textContent).not.toMatch(/\b(telemetr|measur|track|count)\w*\b/i);
    expect(btn.textContent).toMatch(/Usage data/);
    expect(btn.title).toMatch(/Usage data is on/);
  });
});
