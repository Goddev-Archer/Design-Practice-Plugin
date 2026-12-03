import type { SecurityWarning } from '../shared/protocol';

const statusBadge = document.getElementById('status-badge')!;
const tokenInput = document.getElementById('token-input') as HTMLInputElement;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const saveBtn = document.getElementById('save-btn')!;
const pickBtn = document.getElementById('pick-btn')!;
const closeTabsBtn = document.getElementById('close-tabs-btn')!;
const agentTabsCount = document.getElementById('agent-tabs-count')!;
const warningBox = document.getElementById('warning-box')!;
const warningList = document.getElementById('warning-list')!;
const clearWarningsBtn = document.getElementById('clear-warnings')!;

async function refresh() {
  const res = (await chrome.runtime.sendMessage({ type: 'POPUP_GET_STATUS' })) as {
    status: string;
    hasToken: boolean;
    port: number;
    agentTabIds: number[];
    warnings: SecurityWarning[];
  };

  statusBadge.textContent = res.status;
  statusBadge.className = `badge ${res.status === 'connected' ? 'badge-on' : 'badge-off'}`;
  portInput.value = String(res.port || 49152);
  if (res.hasToken && !tokenInput.value) {
    tokenInput.placeholder = 'Token saved (paste new to replace)';
  }
  agentTabsCount.textContent = `Isolated Agent Tabs: ${res.agentTabIds.length}`;

  if (res.warnings.length > 0) {
    warningBox.classList.remove('hidden');
    warningList.replaceChildren(
      ...res.warnings.map((w) => {
        const li = document.createElement('li');
        li.textContent = `${w.reason} (${w.target})`;
        return li;
      }),
    );
  } else {
    warningBox.classList.add('hidden');
  }
}

saveBtn.addEventListener('click', async () => {
  const stored = await chrome.storage.local.get(['bridgeToken']);
  const token = tokenInput.value.trim() || String(stored.bridgeToken ?? '');
  const port = Number(portInput.value) || 49152;
  await chrome.runtime.sendMessage({ type: 'POPUP_SAVE_CONFIG', token, port });
  tokenInput.value = '';
  await refresh();
});

pickBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_START_PICKER' });
  window.close();
});

closeTabsBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_CLOSE_AGENT_TABS' });
  await refresh();
});

clearWarningsBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'POPUP_CLEAR_WARNINGS' });
  await refresh();
});

void refresh();
