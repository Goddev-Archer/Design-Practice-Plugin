export interface Point2D {
  x: number;
  y: number;
}

export interface PointerGestureOptions {
  mode: 'hover' | 'drag' | 'wheel';
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  coordSpace: 'percent' | 'pixels';
  durationMs: number;
  keyframeCount: number;
  wheelDeltaY: number;
  record: boolean;
}

export async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: 'Encode hover screencast frames to WebM and crop PNG screenshots locally.',
  });
}

export function evalQuadraticBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const u = 1 - t;
  return {
    x: Math.round(u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x),
    y: Math.round(u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y),
  };
}

export async function recordHoverAnimation(
  tabId: number,
  selector: string,
  durationMs: number,
  keyframeCount: number,
): Promise<Record<string, unknown>> {
  await ensureOffscreenDocument();
  await chrome.tabs.update(tabId, { active: true });

  const [boxResult] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
      const r = el.getBoundingClientRect();
      return {
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
      };
    },
    args: [selector],
  });

  const rect = boxResult?.result;
  if (!rect) {
    throw new Error(`Selector '${selector}' not found on tab ${tabId}`);
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['inspector.js'],
  });

  const [preStyleRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (sel: string) => window.__designPracticeStyleSnapshot?.(sel) ?? null,
    args: [selector],
  });
  const preStyle = (preStyleRes?.result ?? {}) as Record<string, string>;

  const debuggee = { tabId };
  const frames: string[] = [];
  let hoverStyle: Record<string, string> = {};
  let anims: unknown[] = [];

  const onDebuggerEvent = (
    source: chrome.debugger.Debuggee,
    method: string,
    params?: { data?: string; sessionId?: number },
  ) => {
    if (source.tabId !== tabId || method !== 'Page.screencastFrame' || !params) return;
    if (params.data && frames.length < 90) {
      frames.push(params.data);
    }
    if (typeof params.sessionId === 'number') {
      void chrome.debugger
        .sendCommand(debuggee, 'Page.screencastFrameAck', { sessionId: params.sessionId })
        .catch(() => {});
    }
  };

  await chrome.debugger.attach(debuggee, '1.3');
  chrome.debugger.onEvent.addListener(onDebuggerEvent);
  try {
    await chrome.debugger.sendCommand(debuggee, 'Page.enable');
    await chrome.debugger.sendCommand(debuggee, 'Page.startScreencast', {
      format: 'png',
      everyNthFrame: 1,
      maxWidth: 1280,
      maxHeight: 900,
    });

    const initialSnap = (await chrome.debugger.sendCommand(
      debuggee,
      'Page.captureScreenshot',
      { format: 'png' },
    )) as { data?: string };
    if (initialSnap?.data) frames.push(initialSnap.data);

    const startX = Math.max(4, rect.x - 40);
    const startY = Math.max(4, rect.y - 40);

    await moveMouseSmooth(debuggee, startX, startY, rect.cx, rect.cy, 12, Math.round(durationMs * 0.25));
    await sleep(Math.max(350, Math.round(durationMs * 0.45)));

    const peakSnap = (await chrome.debugger.sendCommand(
      debuggee,
      'Page.captureScreenshot',
      { format: 'png' },
    )) as { data?: string };
    if (peakSnap?.data) frames.push(peakSnap.data);

    const [hoverRes] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (sel: string) => ({
        style: window.__designPracticeStyleSnapshot?.(sel) ?? {},
        anims: window.__designPracticeAnimSnapshot?.() ?? [],
      }),
      args: [selector],
    });
    hoverStyle = (hoverRes?.result?.style ?? {}) as Record<string, string>;
    anims = (hoverRes?.result?.anims ?? []) as unknown[];

    await moveMouseSmooth(debuggee, rect.cx, rect.cy, startX, startY, 10, Math.round(durationMs * 0.2));

    const endSnap = (await chrome.debugger.sendCommand(
      debuggee,
      'Page.captureScreenshot',
      { format: 'png' },
    )) as { data?: string };
    if (endSnap?.data) frames.push(endSnap.data);

    await chrome.debugger.sendCommand(debuggee, 'Page.stopScreencast').catch(() => {});
  } finally {
    chrome.debugger.onEvent.removeListener(onDebuggerEvent);
    await chrome.debugger.detach(debuggee).catch(() => {});
  }

  const encResult = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_ENCODE_FRAMES',
    frames,
    durationMs,
    keyframeCount,
  })) as {
    ok: boolean;
    webmBase64?: string;
    keyframes?: string[];
    error?: string;
  };
  if (!encResult?.ok) {
    throw new Error(encResult?.error ?? 'Offscreen WebM encoding failed');
  }

  const styleDiff: Record<string, { before: string; hover: string }> = {};
  for (const key of Object.keys(hoverStyle)) {
    if (preStyle[key] !== hoverStyle[key]) {
      styleDiff[key] = { before: preStyle[key] ?? '', hover: hoverStyle[key] ?? '' };
    }
  }

  return {
    webmBase64: encResult.webmBase64 ?? '',
    keyframes: encResult.keyframes ?? [],
    animations: anims,
    styleDiff,
  };
}

export async function recordPointerGesture(
  tabId: number,
  opts: PointerGestureOptions,
): Promise<Record<string, unknown>> {
  await ensureOffscreenDocument();
  await chrome.tabs.update(tabId, { active: true });

  const [vpRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({ width: window.innerWidth, height: window.innerHeight }),
  });
  const vp = (vpRes?.result ?? { width: 1280, height: 720 }) as { width: number; height: number };

  const toPx = (pt: Point2D): Point2D =>
    opts.coordSpace === 'percent'
      ? {
          x: Math.max(0, Math.min(vp.width - 1, Math.round((pt.x / 100) * vp.width))),
          y: Math.max(0, Math.min(vp.height - 1, Math.round((pt.y / 100) * vp.height))),
        }
      : {
          x: Math.max(0, Math.min(vp.width - 1, Math.round(pt.x))),
          y: Math.max(0, Math.min(vp.height - 1, Math.round(pt.y))),
        };

  const p0 = toPx(opts.p0);
  const p1 = toPx(opts.p1);
  const p2 = toPx(opts.p2);

  const debuggee = { tabId };
  const frames: string[] = [];

  const onDebuggerEvent = (
    source: chrome.debugger.Debuggee,
    method: string,
    params?: { data?: string; sessionId?: number },
  ) => {
    if (source.tabId !== tabId || method !== 'Page.screencastFrame' || !params) return;
    if (params.data && frames.length < 90) {
      frames.push(params.data);
    }
    if (typeof params.sessionId === 'number') {
      void chrome.debugger
        .sendCommand(debuggee, 'Page.screencastFrameAck', { sessionId: params.sessionId })
        .catch(() => {});
    }
  };

  await chrome.debugger.attach(debuggee, '1.3');
  if (opts.record) {
    chrome.debugger.onEvent.addListener(onDebuggerEvent);
  }

  try {
    if (opts.record) {
      await chrome.debugger.sendCommand(debuggee, 'Page.enable');
      await chrome.debugger.sendCommand(debuggee, 'Page.startScreencast', {
        format: 'png',
        everyNthFrame: 1,
        maxWidth: 1280,
        maxHeight: 900,
      });
      const snap0 = (await chrome.debugger.sendCommand(debuggee, 'Page.captureScreenshot', {
        format: 'png',
      })) as { data?: string };
      if (snap0?.data) frames.push(snap0.data);
    }

    const steps = Math.max(16, Math.min(60, Math.round(opts.durationMs / 45)));
    const stepDelay = Math.max(14, Math.round((opts.durationMs * 0.72) / steps));

    if (opts.mode === 'wheel') {
      await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p0.x,
        y: p0.y,
      });
      const wheelSteps = Math.max(8, Math.min(30, Math.round(opts.durationMs / 80)));
      const perStepDelta = opts.wheelDeltaY / wheelSteps;
      for (let i = 0; i < wheelSteps; i++) {
        const pt = evalQuadraticBezier(p0, p1, p2, i / Math.max(1, wheelSteps - 1));
        await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: pt.x,
          y: pt.y,
          deltaX: 0,
          deltaY: perStepDelta,
        });
        await sleep(Math.max(20, Math.round((opts.durationMs * 0.65) / wheelSteps)));
        if (opts.record && i === Math.floor(wheelSteps / 2)) {
          const midSnap = (await chrome.debugger.sendCommand(
            debuggee,
            'Page.captureScreenshot',
            { format: 'png' },
          )) as { data?: string };
          if (midSnap?.data) frames.push(midSnap.data);
        }
      }
      await sleep(Math.max(250, Math.round(opts.durationMs * 0.25)));
    } else {
      await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p0.x,
        y: p0.y,
      });
      await sleep(60);

      if (opts.mode === 'drag') {
        await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: p0.x,
          y: p0.y,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        await sleep(40);
      }

      for (let i = 1; i <= steps; i++) {
        const pt = evalQuadraticBezier(p0, p1, p2, i / steps);
        await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: pt.x,
          y: pt.y,
          ...(opts.mode === 'drag' ? { button: 'left', buttons: 1 } : {}),
        });
        await sleep(stepDelay);
        if (opts.record && i === Math.floor(steps / 2)) {
          const midSnap = (await chrome.debugger.sendCommand(
            debuggee,
            'Page.captureScreenshot',
            { format: 'png' },
          )) as { data?: string };
          if (midSnap?.data) frames.push(midSnap.data);
        }
      }

      if (opts.mode === 'drag') {
        await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: p2.x,
          y: p2.y,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
      }

      await sleep(Math.max(250, Math.round(opts.durationMs * 0.22)));
    }

    if (opts.record) {
      const snapEnd = (await chrome.debugger.sendCommand(debuggee, 'Page.captureScreenshot', {
        format: 'png',
      })) as { data?: string };
      if (snapEnd?.data) frames.push(snapEnd.data);
      await chrome.debugger.sendCommand(debuggee, 'Page.stopScreencast').catch(() => {});
    }
  } finally {
    if (opts.record) {
      chrome.debugger.onEvent.removeListener(onDebuggerEvent);
    }
    await chrome.debugger.detach(debuggee).catch(() => {});
  }

  let webmBase64 = '';
  let keyframes: string[] = [];
  if (opts.record && frames.length > 0) {
    const encResult = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_ENCODE_FRAMES',
      frames,
      durationMs: opts.durationMs,
      keyframeCount: opts.keyframeCount,
    })) as {
      ok: boolean;
      webmBase64?: string;
      keyframes?: string[];
      error?: string;
    };
    if (!encResult?.ok) {
      throw new Error(encResult?.error ?? 'Offscreen WebM encoding failed');
    }
    webmBase64 = encResult.webmBase64 ?? '';
    keyframes = encResult.keyframes ?? [];
  }

  return {
    mode: opts.mode,
    viewport: vp,
    resolvedPointsPx: { p0, p1, p2 },
    capturedFrames: frames.length,
    webmBase64,
    keyframes,
  };
}

async function moveMouseSmooth(
  debuggee: chrome.debugger.Debuggee,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  steps: number,
  totalMs: number,
) {
  const stepDelay = Math.max(12, Math.round(totalMs / steps));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(fromX + (toX - fromX) * t);
    const y = Math.round(fromY + (toY - fromY) * t);
    await chrome.debugger.sendCommand(debuggee, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
    });
    await sleep(stepDelay);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
