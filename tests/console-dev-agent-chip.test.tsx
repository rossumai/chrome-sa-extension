// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { h, render } from 'preact';
import Rail from '../src/console/components/Rail.jsx';
import { activeApp, experimentalUnlocked, devAgentChip } from '../src/console/store.js';

// The chip says the Console's Fabry calls go to a development agent (dev builds only; the
// Console sets devAgentChip at boot from src/agent/devAgent.ts devAgentLabel).
function mount() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(<Rail />, root);
  return root;
}

describe('DEV AGENT chip on the rail', () => {
  beforeEach(() => {
    activeApp.value = 'mdh';
    experimentalUnlocked.value = false;
    document.body.innerHTML = '';
  });

  it('names a local agent', () => {
    devAgentChip.value = 'local';
    expect(mount().querySelector('[data-dev-agent]')?.textContent).toBe('DEV AGENT · local');
  });

  it('names a review app', () => {
    devAgentChip.value = 'MR 7';
    expect(mount().querySelector('[data-dev-agent]')?.textContent).toBe('DEV AGENT · MR 7');
  });

  it('is absent on the production agent', () => {
    devAgentChip.value = null;
    expect(mount().querySelector('[data-dev-agent]')).toBeNull();
  });
});
