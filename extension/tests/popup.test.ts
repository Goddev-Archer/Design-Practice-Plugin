// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const POPUP_DOM = `
  <main class="shell">
    <header class="header">
      <span id="status-pill" class="status-pill status-off">
        <span class="status-dot"></span>
        <span id="status-text">Disconnected</span>
      </span>
      <button id="settings-toggle-btn" type="button"></button>
    </header>
    <section id="warning-banner" class="warning-banner hidden">
      <button id="warning-toggle-btn" type="button" aria-expanded="false">
        <span id="warning-count">0</span>
      </button>
      <button id="clear-warnings" type="button">Clear</button>
      <p id="warning-preview"></p>
      <ul id="warning-list" class="hidden"></ul>
    </section>
    <section id="workspace-view" class="view hidden">
      <button id="pick-btn" type="button">Pick Element for Agent</button>
      <p id="pick-feedback" class="hidden"></p>
      <span id="agent-tabs-count">0</span>
      <button id="close-tabs-btn" class="hidden" type="button">Close All</button>
      <ul id="agent-tabs-list"></ul>
      <p id="tabs-empty"></p>
    </section>
    <section id="connect-view" class="view">
      <span id="connect-heading">Connect to Local Bridge</span>
      <button id="close-settings-btn" class="hidden" type="button">Back</button>
      <button id="copy-cmd-btn" type="button">Copy</button>
      <span id="token-saved-hint" class="hidden">Token saved</span>
      <input id="token-input" type="password" />
      <button id="toggle-token-btn" type="button">
        <span id="eye-icon-show"></span>
        <span id="eye-icon-hide" class="hidden"></span>
      </button>
      <input id="port-input" type="number" value="49152" />
      <button id="save-btn" type="button">Connect</button>
      <p id="connection-hint" class="hidden"></p>
      <div id="disconnect-row" class="hidden">
        <button id="disconnect-btn" type="button">Disconnect</button>
      </div>
    </section>
  </main>
`;

function setupDomAndChromeMock(initialResponse: Record<string, unknown>) {
  document.body.innerHTML = POPUP_DOM;

  const sendMessage = vi.fn(async (msg: { type: string }) => {
    if (msg.type === 'POPUP_GET_STATUS') {
      return initialResponse;
    }
    return { ok: true, status: 'connected', lastError: null };
  });

  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: { sendMessage },
    storage: {
      local: {
        get: vi.fn(async () => ({ bridgeToken: 'abc123' })),
      },
    },
  };

  return { sendMessage };
}

describe('Extension Popup State Machine', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('shows primary workspace and hides setup form when connected', async () => {
    setupDomAndChromeMock({
      status: 'connected',
      lastError: null,
      hasToken: true,
      port: 49152,
      agentTabIds: [101],
      agentTabs: [
        {
          tabId: 101,
          url: 'https://example.com/showcase',
          title: 'Example Showcase',
          active: true,
        },
      ],
      warnings: [],
    });

    await import('../src/popup/popup');
    await new Promise((r) => setTimeout(r, 10));

    expect(document.getElementById('workspace-view')!.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('connect-view')!.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('status-text')!.textContent).toBe('Connected · :49152');
    expect(document.getElementById('agent-tabs-count')!.textContent).toBe('1');
    expect(document.getElementById('agent-tabs-list')!.children.length).toBe(1);
    expect(document.getElementById('warning-banner')!.classList.contains('hidden')).toBe(true);

    // Clicking settings toggle opens Bridge Settings
    document.getElementById('settings-toggle-btn')!.click();
    expect(document.getElementById('connect-view')!.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('workspace-view')!.classList.contains('hidden')).toBe(true);
  });

  it('shows setup form when disconnected and groups repeated warnings cleanly', async () => {
    setupDomAndChromeMock({
      status: 'disconnected',
      lastError: null,
      hasToken: false,
      port: 49152,
      agentTabIds: [],
      agentTabs: [],
      warnings: [
        {
          timestamp: '2026-12-11T09:00:00Z',
          reason: 'Tab in Agent Group has an unsafe or local URL and remains blocked',
          target: 'http://localhost:3000',
          count: 3,
        },
      ],
    });

    await import('../src/popup/popup');
    await new Promise((r) => setTimeout(r, 10));

    expect(document.getElementById('workspace-view')!.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('connect-view')!.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('warning-banner')!.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('warning-count')!.textContent).toBe('3');
    expect(document.getElementById('warning-list')!.classList.contains('hidden')).toBe(true);

    // Expanding warning details reveals the grouped entry with ×3 badge
    document.getElementById('warning-toggle-btn')!.click();
    expect(document.getElementById('warning-list')!.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('warning-list')!.textContent).toContain('×3');
    expect(document.getElementById('warning-list')!.textContent).toContain('http://localhost:3000');
  });
});
