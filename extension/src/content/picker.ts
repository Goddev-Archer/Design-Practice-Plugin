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
    'position:fixed;border:2px solid #38bdf8;background:rgba(56,189,248,0.14);border-radius:4px;pointer-events:none;transition:all 60ms ease-out;display:none;';

  const label = document.createElement('div');
  label.style.cssText =
    'position:fixed;background:#0f172a;color:#f8fafc;font:600 11px/1.3 ui-monospace,monospace;padding:4px 8px;border-radius:4px;border:1px solid #38bdf8;pointer-events:none;display:none;white-space:nowrap;';

  const banner = document.createElement('div');
  banner.textContent = 'Design Practice Picker: Hover & click an element to send to AI Agent (ESC to cancel)';
  banner.style.cssText =
    'position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#0f172a;color:#f8fafc;font:600 12px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:999px;border:1px solid #38bdf8;box-shadow:0 8px 24px rgba(0,0,0,0.35);pointer-events:none;';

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
    label.style.left = `${Math.max(8, rect.left)}px`;
    label.style.top = `${Math.max(8, rect.top - 26)}px`;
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
