import { runDomInspection } from './inspector_core';

const PICKER_HOST_ID = '__design_practice_picker_host__';

function buildUniqueSelector(el: Element): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === Node.ELEMENT_NODE && parts.length < 4) {
    let segment = current.tagName.toLowerCase();
    if (current.parentElement) {
      const siblings = Array.from(current.parentElement.children).filter(
        (c) => c.tagName === current!.tagName,
      );
      if (siblings.length > 1) {
        segment += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
    }
    parts.unshift(segment);
    current = current.parentElement;
  }
  return parts.join(' > ');
}

function startElementPicker() {
  const existing = document.getElementById(PICKER_HOST_ID);
  if (existing) {
    existing.remove();
    return;
  }

  const host = document.createElement('div');
  host.id = PICKER_HOST_ID;
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;border:1.5px solid #38bdf8;background:rgba(56,189,248,0.12);border-radius:4px;pointer-events:none;transition:left 50ms ease-out,top 50ms ease-out,width 50ms ease-out,height 50ms ease-out;display:none;';

  const label = document.createElement('div');
  label.style.cssText =
    'position:fixed;background:#09090b;color:#fafafa;font:600 11px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace;padding:4px 7px;border-radius:5px;border:1px solid rgba(255,255,255,0.16);box-shadow:0 4px 12px rgba(0,0,0,0.45);pointer-events:none;display:none;white-space:nowrap;';

  const banner = document.createElement('div');
  banner.style.cssText =
    'position:fixed;top:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;background:rgba(9,9,11,0.92);backdrop-filter:blur(8px);color:#fafafa;font:500 12px/1.3 system-ui,-apple-system,sans-serif;padding:7px 12px;border-radius:999px;border:1px solid rgba(255,255,255,0.14);box-shadow:0 10px 28px rgba(0,0,0,0.45);pointer-events:none;white-space:nowrap;';

  const dot = document.createElement('span');
  dot.style.cssText =
    'width:7px;height:7px;border-radius:50%;background:#38bdf8;flex-shrink:0;';

  const bannerText = document.createElement('span');
  bannerText.textContent = 'Click an element to send to AI Agent';

  const escKey = document.createElement('kbd');
  escKey.textContent = 'Esc';
  escKey.style.cssText =
    'font:600 10px/1 ui-monospace,SFMono-Regular,monospace;color:#a1a1aa;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.14);border-radius:4px;padding:3px 5px;';

  banner.append(dot, bannerText, escKey);
  shadow.append(box, label, banner);
  document.documentElement.appendChild(host);

  let currentTarget: Element | null = null;

  const cleanup = () => {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    host.remove();
  };

  const onMove = (ev: MouseEvent) => {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!el || el === host || host.contains(el)) return;
    currentTarget = el;
    const rect = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;

    label.style.display = 'block';
    label.textContent = `${el.tagName.toLowerCase()} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
    const labelRect = label.getBoundingClientRect();
    const clampedLeft = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - labelRect.width - 8),
    );
    const preferredTop =
      rect.top >= labelRect.height + 10
        ? rect.top - labelRect.height - 6
        : Math.min(window.innerHeight - labelRect.height - 8, rect.bottom + 6);
    label.style.left = `${clampedLeft}px`;
    label.style.top = `${Math.max(8, preferredTop)}px`;
  };

  const onClick = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    const target = currentTarget;
    cleanup();
    if (!target) return;

    const selector = buildUniqueSelector(target);
    const inspection = runDomInspection(document, window, selector);
    // Wait two animation frames so the browser repaints without the picker overlay before captureVisibleTab
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        chrome.runtime.sendMessage({
          type: 'PICKER_RESULT',
          selector,
          inspection,
        });
      });
    });
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      cleanup();
    }
  };

  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
}

startElementPicker();
