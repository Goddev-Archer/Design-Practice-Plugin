import { captureStyleSnapshot, runDomInspection } from './inspector_core';

declare global {
  interface Window {
    __designPracticeInspect?: (selector?: string | null) => ReturnType<typeof runDomInspection>;
    __designPracticeStyleSnapshot?: (selector: string) => Record<string, string> | null;
    __designPracticeAnimSnapshot?: () => Array<{ name: string; playState: string; duration: unknown }>;
  }
}

window.__designPracticeInspect = (selector?: string | null) =>
  runDomInspection(document, window, selector);

window.__designPracticeStyleSnapshot = (selector: string) => {
  const el = document.querySelector(selector);
  if (!el) return null;
  return captureStyleSnapshot(el, window);
};

window.__designPracticeAnimSnapshot = () =>
  document.getAnimations().map((anim) => ({
    name: (anim as CSSAnimation).animationName ?? anim.id ?? 'waapi',
    playState: anim.playState,
    duration: anim.effect?.getComputedTiming?.().duration ?? 'auto',
  }));
