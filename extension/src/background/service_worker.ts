import type {
  BridgeRequest,
  BridgeResponse,
  InspectionPayload,
  SecurityWarning,
} from '../shared/protocol';
import {
  cropScreenshot,
  recordHoverAnimation,
  recordPointerGesture,
  type Point2D,
} from './hover_recorder';

const AGENT_GROUP_TITLE = 'AI Design Inspector';
const DEFAULT_BRIDGE_PORT = 49152;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
let lastConnectionError: string | null = null;
let manualDisconnect = false;

async function getConfig() {
  const stored = await chrome.storage.local.get(['bridgeToken', 'bridgePort']);
  return {
    token: typeof stored.bridgeToken === 'string' ? stored.bridgeToken.trim() : '',
    port: typeof stored.bridgePort === 'number' ? stored.bridgePort : DEFAULT_BRIDGE_PORT,
  };
}

async function getAgentTabIds(): Promise<Set<number>> {
  const session = await chrome.storage.session.get(['agentTabIds']);
  const arr = Array.isArray(session.agentTabIds) ? (session.agentTabIds as number[]) : [];
  return new Set(arr);
}

async function saveAgentTabIds(ids: Set<number>) {
  await chrome.storage.session.set({ agentTabIds: Array.from(ids) });
}

async function getAgentGroupId(): Promise<number | null> {
  const session = await chrome.storage.session.get(['agentGroupId']);
  return typeof session.agentGroupId === 'number' ? session.agentGroupId : null;
}

async function saveAgentGroupId(groupId: number | null) {
  await chrome.storage.session.set({ agentGroupId: groupId });
}

async function recordSecurityWarning(reason: string, rawTarget: string) {
  const target = rawTarget.trim();
  const timestamp = new Date().toISOString();
  const stored = await chrome.storage.local.get(['securityWarnings']);
  const list = Array.isArray(stored.securityWarnings)
    ? (stored.securityWarnings as SecurityWarning[])
    : [];

  let next: SecurityWarning[];
  const head = list[0];
  if (head && head.reason === reason && head.target === target) {
    next = [
      { ...head, timestamp, count: (head.count ?? 1) + 1 },
      ...list.slice(1),
    ];
  } else {
    const warning: SecurityWarning = {
      timestamp,
      reason,
      target,
      count: 1,
    };
    next = [warning, ...list].slice(0, 20);
  }
  await chrome.storage.local.set({ securityWarnings: next });

  // Visual badge + desktop notification popup
  await chrome.action.setBadgeText({ text: '!' });
  await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });

  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: 'Design Practice Inspector: Access Blocked',
    message: target ? `${reason}\nTarget: ${target}` : reason,
    priority: 2,
  });

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        event: 'security_warning',
        payload: { timestamp, reason, target },
      }),
    );
  }
}

async function assertAgentTab(tabId: number, actionName: string): Promise<chrome.tabs.Tab> {
  const agentTabs = await getAgentTabIds();
  if (!agentTabs.has(tabId)) {
    await recordSecurityWarning(
      `Agent attempted '${actionName}' on an unapproved tab`,
      `tab #${tabId}`,
    );
    throw new Error(
      `Tab isolation violation: Tab ${tabId} is not part of the isolated Agent Tab Group.`,
    );
  }
  const tab = await chrome.tabs.get(tabId);
  return tab;
}

async function connectBridge() {
  if (manualDisconnect) {
    connectionStatus = 'disconnected';
    return;
  }
  const { token, port } = await getConfig();
  if (!token) {
    connectionStatus = 'disconnected';
    lastConnectionError = null;
    await chrome.action.setBadgeText({ text: '' }).catch(() => {});
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  connectionStatus = 'connecting';
  let opened = false;
  const url = `ws://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`;
  const socket = new WebSocket(url);
  ws = socket;

  socket.onopen = () => {
    opened = true;
    connectionStatus = 'connected';
    lastConnectionError = null;
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#0ea5e9' });
  };

  socket.onmessage = async (event) => {
    let req: BridgeRequest;
    try {
      req = JSON.parse(String(event.data)) as BridgeRequest;
    } catch {
      return;
    }

    const response = await handleBridgeRequest(req);
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(response));
    }
  };

  socket.onerror = () => {
    connectionStatus = 'error';
    lastConnectionError = `Unable to reach local bridge on 127.0.0.1:${port}.`;
  };

  socket.onclose = () => {
    if (ws === socket) ws = null;
    if (manualDisconnect) {
      connectionStatus = 'disconnected';
      lastConnectionError = null;
      return;
    }
    if (!opened && connectionStatus !== 'error') {
      connectionStatus = 'error';
      lastConnectionError = `Bridge connection closed on port ${port}. Check token & server.`;
    } else if (opened) {
      connectionStatus = 'disconnected';
    }
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (manualDisconnect) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    void connectBridge();
  }, 3000);
}

async function handleBridgeRequest(req: BridgeRequest): Promise<BridgeResponse> {
  try {
    switch (req.action) {
      case 'open_tab': {
        const url = String(req.payload.url ?? '');
        const tab = await openIsolatedAgentTab(url);
        return { id: req.id, ok: true, data: { tabId: tab.id, url: tab.url, title: tab.title } };
      }
      case 'interact_tab': {
        const tabId = Number(req.payload.tabId);
        await assertAgentTab(tabId, 'interact_tab');
        const result = await interactWithTab(tabId, req.payload);
        return { id: req.id, ok: true, data: result };
      }
      case 'inspect_tab': {
        const tabId = Number(req.payload.tabId);
        await assertAgentTab(tabId, 'inspect_tab');
        const selector =
          typeof req.payload.selector === 'string' ? req.payload.selector : null;
        const includeScreenshot = Boolean(req.payload.includeScreenshot ?? true);
        const showGrid = Boolean(req.payload.showGrid ?? false);
        const result = await inspectTab(tabId, selector, includeScreenshot, showGrid);
        return { id: req.id, ok: true, data: result };
      }
      case 'record_hover': {
        const tabId = Number(req.payload.tabId);
        await assertAgentTab(tabId, 'record_hover');
        const selector = String(req.payload.selector ?? '');
        const durationMs = Number(req.payload.durationMs ?? 2600);
        const keyframeCount = Number(req.payload.keyframeCount ?? 4);
        const result = await recordHoverAnimation(tabId, selector, durationMs, keyframeCount);
        return { id: req.id, ok: true, data: result };
      }
      case 'pointer_gesture': {
        const tabId = Number(req.payload.tabId);
        await assertAgentTab(tabId, 'pointer_gesture');
        const modeRaw = String(req.payload.mode ?? 'hover');
        const mode: 'hover' | 'drag' | 'wheel' =
          modeRaw === 'drag' || modeRaw === 'wheel' ? modeRaw : 'hover';
        const p0 = (req.payload.p0 ?? { x: 20, y: 50 }) as Point2D;
        const p1 = (req.payload.p1 ?? { x: 50, y: 40 }) as Point2D;
        const p2 = (req.payload.p2 ?? { x: 80, y: 50 }) as Point2D;
        const coordSpace = req.payload.coordSpace === 'pixels' ? 'pixels' : 'percent';
        const durationMs = Number(req.payload.durationMs ?? 2200);
        const keyframeCount = Number(req.payload.keyframeCount ?? 5);
        const wheelDeltaY = Number(req.payload.wheelDeltaY ?? 600);
        const record = Boolean(req.payload.record ?? true);
        const result = await recordPointerGesture(tabId, {
          mode,
          p0,
          p1,
          p2,
          coordSpace,
          durationMs,
          keyframeCount,
          wheelDeltaY,
          record,
        });
        return { id: req.id, ok: true, data: result };
      }
      case 'list_tabs': {
        const tabs = await listIsolatedAgentTabs();
        return { id: req.id, ok: true, data: { tabs } };
      }
      case 'show_warning': {
        const reason = String(req.payload.reason ?? 'Unauthorized access blocked');
        const target = String(req.payload.target ?? 'unknown');
        await recordSecurityWarning(reason, target);
        return { id: req.id, ok: true, data: { notified: true } };
      }
      default:
        return { id: req.id, ok: false, error: `Unknown bridge action: ${req.action}` };
    }
  } catch (err: unknown) {
    return {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function openIsolatedAgentTab(url: string): Promise<chrome.tabs.Tab> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    await recordSecurityWarning('Blocked unsafe URL scheme', url);
    throw new Error(`Unsafe URL scheme: ${parsed.protocol}`);
  }

  const tab = await chrome.tabs.create({ url, active: true });
  if (!tab.id) throw new Error('Failed to create tab');

  const agentTabs = await getAgentTabIds();
  agentTabs.add(tab.id);
  await saveAgentTabIds(agentTabs);

  // Group inside dedicated 'AI Design Inspector' tab group when supported
  if (chrome.tabs.group && chrome.tabGroups) {
    try {
      const existingGroup = await getAgentGroupId();
      const groupId = await chrome.tabs.group({
        tabIds: [tab.id],
        ...(existingGroup !== null ? { groupId: existingGroup } : {}),
      });
      await saveAgentGroupId(groupId);
      await chrome.tabGroups.update(groupId, {
        title: AGENT_GROUP_TITLE,
        color: 'cyan',
      });
    } catch {
      // Fallback if previous group no longer exists: create a fresh group
      const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
      await saveAgentGroupId(groupId);
      await chrome.tabGroups.update(groupId, {
        title: AGENT_GROUP_TITLE,
        color: 'cyan',
      });
    }
  }

  await waitForTabLoad(tab.id, 12000);
  return await chrome.tabs.get(tab.id);
}

function waitForTabLoad(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    const listener = (updatedId: number, info: chrome.tabs.TabChangeInfo) => {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function interactWithTab(tabId: number, payload: Record<string, unknown>) {
  const action = String(payload.action ?? '');
  if (action === 'viewport') {
    const tab = await chrome.tabs.get(tabId);
    if (tab.windowId && payload.width && payload.height) {
      await chrome.windows.update(tab.windowId, {
        width: Number(payload.width),
        height: Number(payload.height),
      });
    }
    return { ok: true, action };
  }

  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (act: string, sel: string | null, scrollY: number | null, isPct: boolean) => {
      if (act === 'scroll') {
        if (sel) {
          document.querySelector(sel)?.scrollIntoView({ behavior: 'instant', block: 'center' });
        } else if (scrollY !== null) {
          const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const targetY = isPct ? (maxY * Math.max(0, Math.min(100, scrollY))) / 100 : scrollY;
          window.scrollTo({ top: targetY, behavior: 'instant' });
        }
        return { scrollY: window.scrollY };
      }

      if (!sel) throw new Error('selector is required for click/hover');
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Selector not found: ${sel}`);

      if (act === 'click') {
        (el as HTMLElement).click();
        return { clicked: sel };
      }
      if (act === 'hover') {
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        return { hovered: sel };
      }
      throw new Error(`Unsupported interaction action: ${act}`);
    },
    args: [
      action,
      typeof payload.selector === 'string' ? payload.selector : null,
      typeof payload.scrollY === 'number' ? payload.scrollY : null,
      Boolean(payload.scrollPercent),
    ],
  });

  return res?.result ?? { ok: true };
}

async function inspectTab(
  tabId: number,
  selector: string | null,
  includeScreenshot: boolean,
  showGrid = false,
): Promise<InspectionPayload> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['inspector.js'],
  });

  const [execRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (sel: string | null) => window.__designPracticeInspect?.(sel) ?? null,
    args: [selector],
  });

  const payload = execRes?.result as InspectionPayload | null;
  if (!payload) {
    throw new Error('Failed to inspect tab DOM');
  }

  if (includeScreenshot) {
    const tab = await chrome.tabs.get(tabId);
    await chrome.tabs.update(tabId, { active: true });

    if (showGrid) {
      await toggleCoordinateGrid(tabId, true);
    }
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      if (payload.targetBounds) {
        payload.screenshotBase64 = await cropScreenshot(dataUrl, payload.targetBounds);
      } else {
        payload.screenshotBase64 = dataUrl.split(',')[1] ?? '';
      }
    } finally {
      if (showGrid) {
        await toggleCoordinateGrid(tabId, false).catch(() => {});
      }
    }
  }

  return payload;
}

async function toggleCoordinateGrid(tabId: number, visible: boolean) {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (show: boolean) =>
      new Promise<void>((resolve) => {
        const GRID_ID = '__design_practice_coord_grid__';
        const existing = document.getElementById(GRID_ID);
        if (!show) {
          existing?.remove();
          requestAnimationFrame(() => resolve());
          return;
        }
        if (existing) existing.remove();

        const host = document.createElement('div');
        host.id = GRID_ID;
        host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
        const shadow = host.attachShadow({ mode: 'closed' });

        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', '100%');
        svg.style.cssText = 'display:block;width:100%;height:100%;';

        for (let pct = 10; pct < 100; pct += 10) {
          const vLine = document.createElementNS(svgNS, 'line');
          vLine.setAttribute('x1', `${pct}%`);
          vLine.setAttribute('y1', '0%');
          vLine.setAttribute('x2', `${pct}%`);
          vLine.setAttribute('y2', '100%');
          vLine.setAttribute('stroke', 'rgba(14,165,233,0.45)');
          vLine.setAttribute('stroke-width', '1');
          vLine.setAttribute('stroke-dasharray', '4 4');
          svg.appendChild(vLine);

          const hLine = document.createElementNS(svgNS, 'line');
          hLine.setAttribute('x1', '0%');
          hLine.setAttribute('y1', `${pct}%`);
          hLine.setAttribute('x2', '100%');
          hLine.setAttribute('y2', `${pct}%`);
          hLine.setAttribute('stroke', 'rgba(14,165,233,0.45)');
          hLine.setAttribute('stroke-width', '1');
          hLine.setAttribute('stroke-dasharray', '4 4');
          svg.appendChild(hLine);

          const xLabel = document.createElement('div');
          xLabel.textContent = `${pct}%`;
          xLabel.style.cssText = `position:fixed;left:${pct}%;top:4px;transform:translateX(-50%);background:rgba(15,23,42,0.82);color:#38bdf8;font:700 11px/1 ui-monospace,monospace;padding:2px 4px;border-radius:3px;`;
          shadow.appendChild(xLabel);

          const yLabel = document.createElement('div');
          yLabel.textContent = `${pct}%`;
          yLabel.style.cssText = `position:fixed;top:${pct}%;left:4px;transform:translateY(-50%);background:rgba(15,23,42,0.82);color:#38bdf8;font:700 11px/1 ui-monospace,monospace;padding:2px 4px;border-radius:3px;`;
          shadow.appendChild(yLabel);
        }

        shadow.appendChild(svg);
        document.documentElement.appendChild(host);
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
    args: [visible],
  });
}

function isSafePublicHttpUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function findAgentGroupIds(): Promise<Set<number>> {
  const result = new Set<number>();
  const saved = await getAgentGroupId();
  if (saved !== null) result.add(saved);
  if (chrome.tabGroups?.query) {
    const groups = await chrome.tabGroups.query({ title: AGENT_GROUP_TITLE }).catch(() => []);
    for (const g of groups) {
      result.add(g.id);
    }
    if (saved === null && groups.length > 0) {
      await saveAgentGroupId(groups[0].id);
    }
  }
  return result;
}

async function listIsolatedAgentTabs() {
  const ids = await getAgentTabIds();
  const groupIds = await findAgentGroupIds();
  if (chrome.tabs.query) {
    let changed = false;
    for (const gid of groupIds) {
      const grouped = await chrome.tabs.query({ groupId: gid }).catch(() => []);
      for (const t of grouped) {
        if (t.id && isSafePublicHttpUrl(t.url) && !ids.has(t.id)) {
          ids.add(t.id);
          changed = true;
        }
      }
    }
    if (changed) await saveAgentTabIds(ids);
  }

  const out: Array<{ tabId: number; url: string; title: string; active: boolean }> = [];
  for (const id of Array.from(ids)) {
    try {
      const tab = await chrome.tabs.get(id);
      if (tab.id) {
        out.push({
          tabId: tab.id,
          url: tab.url ?? '',
          title: tab.title ?? '',
          active: Boolean(tab.active),
        });
      }
    } catch {
      ids.delete(id);
    }
  }
  await saveAgentTabIds(ids);
  return out;
}

function isBlankNewTabUrl(rawUrl: string): boolean {
  return (
    rawUrl === '' ||
    rawUrl === 'about:blank' ||
    rawUrl === 'chrome://newtab/' ||
    rawUrl === 'edge://newtab/'
  );
}

// Sync tabs dragged into or out of the isolated Agent Tab Group
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.groupId === undefined && changeInfo.url === undefined) return;
  const agentGroupIds = await findAgentGroupIds();
  if (agentGroupIds.size === 0) return;

  const currentGroupId = changeInfo.groupId ?? tab.groupId;
  const agentTabs = await getAgentTabIds();
  if (typeof currentGroupId === 'number' && agentGroupIds.has(currentGroupId)) {
    const candidateUrl = (tab.url || tab.pendingUrl || '').trim();
    if (isBlankNewTabUrl(candidateUrl)) {
      if (agentTabs.delete(tabId)) {
        await saveAgentTabIds(agentTabs);
      }
      return;
    }
    if (isSafePublicHttpUrl(candidateUrl)) {
      if (!agentTabs.has(tabId)) {
        agentTabs.add(tabId);
        await saveAgentTabIds(agentTabs);
      }
    } else {
      if (agentTabs.delete(tabId)) {
        await saveAgentTabIds(agentTabs);
      }
      await recordSecurityWarning(
        'Tab in Agent Group has an unsafe or local URL and remains blocked',
        candidateUrl || `tab #${tabId}`,
      );
    }
  } else if (agentTabs.delete(tabId)) {
    await saveAgentTabIds(agentTabs);
  }
});

// Clean up agentTabIds when tabs are closed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const agentTabs = await getAgentTabIds();
  if (agentTabs.delete(tabId)) {
    await saveAgentTabIds(agentTabs);
  }
});

// Handle messages from popup and content picker
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'POPUP_GET_STATUS') {
    Promise.all([
      getConfig(),
      listIsolatedAgentTabs(),
      chrome.storage.local.get(['securityWarnings']),
    ]).then(([cfg, agentTabs, stored]) => {
      sendResponse({
        status: connectionStatus,
        lastError: lastConnectionError,
        hasToken: Boolean(cfg.token),
        port: cfg.port,
        agentTabIds: agentTabs.map((t) => t.tabId),
        agentTabs,
        warnings: stored.securityWarnings ?? [],
      });
    });
    return true;
  }

  if (msg?.type === 'POPUP_SAVE_CONFIG') {
    manualDisconnect = false;
    lastConnectionError = null;
    chrome.storage.local
      .set({ bridgeToken: msg.token, bridgePort: msg.port || DEFAULT_BRIDGE_PORT })
      .then(() => {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        ws?.close();
        ws = null;
        return connectBridge();
      })
      .then(() => {
        setTimeout(() => {
          sendResponse({ ok: true, status: connectionStatus, lastError: lastConnectionError });
        }, 250);
      });
    return true;
  }

  if (msg?.type === 'POPUP_DISCONNECT') {
    manualDisconnect = true;
    lastConnectionError = null;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    ws?.close();
    ws = null;
    connectionStatus = 'disconnected';
    chrome.action
      .setBadgeText({ text: '' })
      .catch(() => {})
      .finally(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg?.type === 'POPUP_START_PICKER') {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      if (!tab?.id) {
        sendResponse({ ok: false, error: 'No active tab found.' });
        return;
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['picker.js'],
        });
        sendResponse({ ok: true });
      } catch (err: unknown) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const friendly = rawMsg.includes('Cannot access')
          ? 'Cannot pick elements on browser system pages. Open a regular webpage first.'
          : rawMsg;
        sendResponse({ ok: false, error: friendly });
      }
    });
    return true;
  }

  if (msg?.type === 'POPUP_FOCUS_TAB') {
    const tabId = Number(msg.tabId);
    chrome.tabs
      .get(tabId)
      .then(async (tab) => {
        if (tab.windowId) {
          await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        await chrome.tabs.update(tabId, { active: true });
        sendResponse({ ok: true });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg?.type === 'POPUP_CLOSE_TAB') {
    const tabId = Number(msg.tabId);
    chrome.tabs
      .remove(tabId)
      .catch(() => {})
      .finally(async () => {
        const ids = await getAgentTabIds();
        if (ids.delete(tabId)) {
          await saveAgentTabIds(ids);
        }
        sendResponse({ ok: true });
      });
    return true;
  }

  if (msg?.type === 'POPUP_CLOSE_AGENT_TABS') {
    getAgentTabIds().then(async (ids) => {
      const list = Array.from(ids);
      if (list.length > 0) {
        await chrome.tabs.remove(list).catch(() => {});
      }
      await saveAgentTabIds(new Set());
      await saveAgentGroupId(null);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg?.type === 'POPUP_CLEAR_WARNINGS') {
    chrome.storage.local.set({ securityWarnings: [] }).then(async () => {
      await chrome.action.setBadgeText({
        text: connectionStatus === 'connected' ? 'ON' : '',
      });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg?.type === 'PICKER_RESULT' && sender.tab) {
    const tab = sender.tab;
    (async () => {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      let screenshotBase64 = dataUrl.split(',')[1] ?? '';
      const inspection = msg.inspection as InspectionPayload;
      if (inspection?.targetBounds) {
        screenshotBase64 = await cropScreenshot(dataUrl, inspection.targetBounds);
      }

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            event: 'user_picked_element',
            payload: {
              url: tab.url ?? '',
              title: tab.title ?? '',
              selector: msg.selector,
              picked_at: new Date().toISOString(),
              inspection,
              screenshot_base64: screenshotBase64,
            },
          }),
        );
      }
    })();
    return false;
  }

  return false;
});

void connectBridge();

chrome.alarms.create('bridge-keepalive', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'bridge-keepalive') {
    void connectBridge();
  }
});
