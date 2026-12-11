import type { IsolatedTabInfo, SecurityWarning } from '../shared/protocol';

interface PopupStatusResponse {
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  lastError?: string | null;
  hasToken: boolean;
  port: number;
  agentTabIds: number[];
  agentTabs?: IsolatedTabInfo[];
  warnings: SecurityWarning[];
}

const statusPill = document.getElementById('status-pill')!;
const statusText = document.getElementById('status-text')!;
const settingsToggleBtn = document.getElementById('settings-toggle-btn')!;

const warningBanner = document.getElementById('warning-banner')!;
const warningToggleBtn = document.getElementById('warning-toggle-btn')!;
const warningCount = document.getElementById('warning-count')!;
const warningPreview = document.getElementById('warning-preview')!;
const warningList = document.getElementById('warning-list')!;
const clearWarningsBtn = document.getElementById('clear-warnings')!;

const workspaceView = document.getElementById('workspace-view')!;
const pickBtn = document.getElementById('pick-btn') as HTMLButtonElement;
const pickFeedback = document.getElementById('pick-feedback')!;
const agentTabsCount = document.getElementById('agent-tabs-count')!;
const closeTabsBtn = document.getElementById('close-tabs-btn')!;
const agentTabsList = document.getElementById('agent-tabs-list')!;
const tabsEmpty = document.getElementById('tabs-empty')!;

const connectView = document.getElementById('connect-view')!;
const connectHeading = document.getElementById('connect-heading')!;
const closeSettingsBtn = document.getElementById('close-settings-btn')!;
const copyCmdBtn = document.getElementById('copy-cmd-btn')!;
const tokenSavedHint = document.getElementById('token-saved-hint')!;
const tokenInput = document.getElementById('token-input') as HTMLInputElement;
const toggleTokenBtn = document.getElementById('toggle-token-btn')!;
const eyeIconShow = document.getElementById('eye-icon-show')!;
const eyeIconHide = document.getElementById('eye-icon-hide')!;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const saveBtn = document.getElementById('save-btn') as HTMLButtonElement;
const connectionHint = document.getElementById('connection-hint')!;
const disconnectRow = document.getElementById('disconnect-row')!;
const disconnectBtn = document.getElementById('disconnect-btn')!;

let settingsOpen = false;
let warningsExpanded = false;
let currentState: PopupStatusResponse | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;

function formatHostname(rawUrl: string): string {
  if (!rawUrl) return 'about:blank';
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return rawUrl;
  }
}

function renderStatus(res: PopupStatusResponse) {
  const portLabel = res.port || 49152;
  statusPill.className = 'status-pill';

  switch (res.status) {
    case 'connected':
      statusPill.classList.add('status-on');
      statusText.textContent = `Connected · :${portLabel}`;
      break;
    case 'connecting':
      statusPill.classList.add('status-connecting');
      statusText.textContent = 'Connecting…';
      break;
    case 'error':
      statusPill.classList.add('status-error');
      statusText.textContent = 'Connection Error';
      break;
    default:
      statusPill.classList.add('status-off');
      statusText.textContent = 'Disconnected';
      break;
  }
}

function renderWarnings(warnings: SecurityWarning[]) {
  if (warnings.length === 0) {
    warningBanner.classList.add('hidden');
    warningsExpanded = false;
    return;
  }

  warningBanner.classList.remove('hidden');
  const totalCount = warnings.reduce((sum, w) => sum + (w.count ?? 1), 0);
  warningCount.textContent = String(totalCount);

  const latest = warnings[0];
  const latestTarget = latest.target?.trim();
  warningPreview.textContent = latestTarget ? `${latest.reason} — ${latestTarget}` : latest.reason;

  warningToggleBtn.setAttribute('aria-expanded', String(warningsExpanded));
  warningPreview.classList.toggle('hidden', warningsExpanded);
  warningList.classList.toggle('hidden', !warningsExpanded);

  warningList.replaceChildren(
    ...warnings.map((w) => {
      const li = document.createElement('li');
      li.className = 'warning-item';

      const head = document.createElement('div');
      head.className = 'warning-item-head';

      const reasonSpan = document.createElement('span');
      reasonSpan.textContent = w.reason;
      head.appendChild(reasonSpan);

      if ((w.count ?? 1) > 1) {
        const badge = document.createElement('span');
        badge.className = 'warning-repeat';
        badge.textContent = `×${w.count}`;
        head.appendChild(badge);
      }

      li.appendChild(head);

      const cleanTarget = w.target?.trim();
      if (cleanTarget) {
        const targetSpan = document.createElement('span');
        targetSpan.className = 'warning-item-target';
        targetSpan.textContent = cleanTarget;
        targetSpan.title = cleanTarget;
        li.appendChild(targetSpan);
      }

      return li;
    }),
  );
}

function renderAgentTabs(tabs: IsolatedTabInfo[]) {
  agentTabsCount.textContent = String(tabs.length);
  closeTabsBtn.classList.toggle('hidden', tabs.length === 0);
  tabsEmpty.classList.toggle('hidden', tabs.length > 0);
  agentTabsList.classList.toggle('hidden', tabs.length === 0);

  agentTabsList.replaceChildren(
    ...tabs.map((tab) => {
      const li = document.createElement('li');
      li.className = 'tab-row';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'tab-focus-btn';
      focusBtn.title = `${tab.title || 'Untitled'}\n${tab.url}`;

      const dot = document.createElement('span');
      dot.className = `tab-dot ${tab.active ? 'is-active' : ''}`;

      const meta = document.createElement('span');
      meta.className = 'tab-meta';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = tab.title || formatHostname(tab.url);

      const hostSpan = document.createElement('span');
      hostSpan.className = 'tab-host';
      hostSpan.textContent = formatHostname(tab.url);

      meta.append(titleSpan, hostSpan);
      focusBtn.append(dot, meta);

      focusBtn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'POPUP_FOCUS_TAB', tabId: tab.tabId });
        window.close();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close-btn';
      closeBtn.title = 'Close tab';
      closeBtn.setAttribute('aria-label', `Close ${tab.title || 'tab'}`);
      closeBtn.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

      closeBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        await chrome.runtime.sendMessage({ type: 'POPUP_CLOSE_TAB', tabId: tab.tabId });
        await refresh();
      });

      li.append(focusBtn, closeBtn);
      return li;
    }),
  );
}

function renderViews(res: PopupStatusResponse) {
  const isConnected = res.status === 'connected';
  const showConnect = !isConnected || settingsOpen;

  settingsToggleBtn.classList.toggle('hidden', !isConnected);
  settingsToggleBtn.classList.toggle('is-active', isConnected && settingsOpen);
  settingsToggleBtn.setAttribute('aria-expanded', String(isConnected && settingsOpen));

  workspaceView.classList.toggle('hidden', showConnect);
  connectView.classList.toggle('hidden', !showConnect);

  connectHeading.textContent = isConnected ? 'Bridge Settings' : 'Connect to Local Bridge';
  closeSettingsBtn.classList.toggle('hidden', !isConnected);
  disconnectRow.classList.toggle('hidden', !isConnected);
  saveBtn.textContent = isConnected ? 'Save & Reconnect' : 'Connect';

  tokenSavedHint.classList.toggle('hidden', !res.hasToken);
  if (document.activeElement !== portInput) {
    portInput.value = String(res.port || 49152);
  }
  if (res.hasToken) {
    tokenInput.placeholder = 'Saved — paste new token to replace';
  } else {
    tokenInput.placeholder = 'Paste 64-character hex token';
  }

  if (res.lastError && !isConnected) {
    connectionHint.textContent = `${res.lastError} Run "design-practice-mcp serve" first.`;
    connectionHint.classList.remove('hidden');
  } else if (res.status !== 'error') {
    connectionHint.classList.add('hidden');
  }
}

async function refresh() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }

  const res = (await chrome.runtime.sendMessage({ type: 'POPUP_GET_STATUS' })) as PopupStatusResponse;
  currentState = res;

  renderStatus(res);
  renderWarnings(res.warnings ?? []);
  renderAgentTabs(res.agentTabs ?? []);
  renderViews(res);

  if (res.status === 'connecting') {
    pollTimer = setTimeout(() => {
      void refresh();
    }, 500);
  }
}

async function submitConnection() {
  connectionHint.classList.add('hidden');
  const stored = await chrome.storage.local.get(['bridgeToken']);
  const pasted = tokenInput.value.trim();
  const token = pasted || String(stored.bridgeToken ?? '').trim();

  if (!token) {
    connectionHint.textContent = 'Paste your bridge token first.';
    connectionHint.classList.remove('hidden');
    tokenInput.focus();
    return;
  }

  const port = Number(portInput.value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    connectionHint.textContent = 'Port must be between 1024 and 65535.';
    connectionHint.classList.remove('hidden');
    portInput.focus();
    return;
  }

  saveBtn.disabled = true;
  saveBtn.textContent = 'Connecting…';

  try {
    const result = (await chrome.runtime.sendMessage({
      type: 'POPUP_SAVE_CONFIG',
      token,
      port,
    })) as { ok: boolean; status?: string; lastError?: string | null };

    tokenInput.value = '';
    if (result?.status === 'connected') {
      settingsOpen = false;
    }
    await refresh();
  } finally {
    saveBtn.disabled = false;
    if (currentState) {
      saveBtn.textContent = currentState.status === 'connected' ? 'Save & Reconnect' : 'Connect';
    }
  }
}

settingsToggleBtn.addEventListener('click', () => {
  settingsOpen = !settingsOpen;
  if (currentState) renderViews(currentState);
});

closeSettingsBtn.addEventListener('click', () => {
  settingsOpen = false;
  if (currentState) renderViews(currentState);
});

warningToggleBtn.addEventListener('click', () => {
  warningsExpanded = !warningsExpanded;
  if (currentState) renderWarnings(currentState.warnings ?? []);
});

clearWarningsBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_CLEAR_WARNINGS' });
  await refresh();
});

copyCmdBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('design-practice-mcp token show');
    copyCmdBtn.textContent = 'Copied';
    copyCmdBtn.classList.add('is-copied');
    setTimeout(() => {
      copyCmdBtn.textContent = 'Copy';
      copyCmdBtn.classList.remove('is-copied');
    }, 1500);
  } catch {
    copyCmdBtn.textContent = 'Failed';
    setTimeout(() => {
      copyCmdBtn.textContent = 'Copy';
    }, 1500);
  }
});

toggleTokenBtn.addEventListener('click', () => {
  const isPassword = tokenInput.type === 'password';
  tokenInput.type = isPassword ? 'text' : 'password';
  eyeIconShow.classList.toggle('hidden', isPassword);
  eyeIconHide.classList.toggle('hidden', !isPassword);
});

saveBtn.addEventListener('click', () => {
  void submitConnection();
});

for (const input of [tokenInput, portInput]) {
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void submitConnection();
    }
  });
}

disconnectBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_DISCONNECT' });
  settingsOpen = false;
  await refresh();
});

pickBtn.addEventListener('click', async () => {
  pickFeedback.classList.add('hidden');
  pickBtn.disabled = true;
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'POPUP_START_PICKER' })) as {
      ok: boolean;
      error?: string;
    };
    if (res?.ok) {
      window.close();
      return;
    }
    pickFeedback.textContent = res?.error || 'Could not start element picker on this tab.';
    pickFeedback.classList.remove('hidden');
  } finally {
    pickBtn.disabled = false;
  }
});

closeTabsBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_CLOSE_AGENT_TABS' });
  await refresh();
});

void refresh();
