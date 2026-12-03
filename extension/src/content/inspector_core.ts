import type {
  AssetPlaceholder,
  FontTokenInput,
  InspectionPayload,
  LayoutNode,
  MotionSummary,
} from '../shared/protocol';

const MAX_LAYOUT_DEPTH = 4;
const MAX_LAYOUT_CHILDREN = 10;

export function runDomInspection(
  doc: Document,
  win: Window,
  selector?: string | null,
): InspectionPayload {
  const rootEl =
    (selector ? doc.querySelector(selector) : null) ?? doc.body ?? doc.documentElement;

  const bgCounts = new Map<string, number>();
  const fgCounts = new Map<string, number>();
  const borderCounts = new Map<string, number>();
  const radiiSet = new Set<string>();
  const shadowSet = new Set<string>();
  const spacingSet = new Set<string>();
  const fontMap = new Map<string, { weights: Set<string>; generic?: string }>();

  const licenseHints = extractFontLicenseHints(doc);
  const elements = rootEl ? [rootEl, ...Array.from(rootEl.querySelectorAll('*')).slice(0, 260)] : [];

  for (const el of elements) {
    if (el.nodeType !== 1) continue;
    const style = win.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;

    recordColor(bgCounts, style.backgroundColor);
    recordColor(fgCounts, style.color);
    if (style.borderTopWidth !== '0px') {
      recordColor(borderCounts, style.borderTopColor);
    }

    if (style.borderRadius && style.borderRadius !== '0px') {
      radiiSet.add(style.borderRadius);
    }
    if (style.boxShadow && style.boxShadow !== 'none') {
      shadowSet.add(style.boxShadow);
    }
    for (const sp of [style.paddingTop, style.paddingLeft, style.gap]) {
      if (sp && sp !== '0px' && sp !== 'normal') {
        spacingSet.add(sp);
      }
    }

    if (style.fontFamily) {
      const parts = style.fontFamily.split(',').map((s) => s.trim());
      const primary = parts[0]?.replace(/^["']|["']$/g, '') ?? '';
      const generic = parts.find((p) =>
        ['sans-serif', 'serif', 'monospace', 'system-ui', 'display'].includes(
          p.toLowerCase(),
        ),
      );
      if (primary) {
        const entry = fontMap.get(primary) ?? { weights: new Set<string>(), generic };
        if (style.fontWeight) entry.weights.add(style.fontWeight);
        if (!entry.generic && generic) entry.generic = generic;
        fontMap.set(primary, entry);
      }
    }
  }

  const fonts: FontTokenInput[] = Array.from(fontMap.entries())
    .slice(0, 12)
    .map(([family, meta]) => ({
      family,
      generic_hint: meta.generic,
      license_hint: licenseHints.get(family.toLowerCase()),
      weights: Array.from(meta.weights).sort(),
    }));

  const assets = collectAssetPlaceholders(rootEl, win);
  const motion = collectMotionSummary(doc, win);
  const layoutSkeleton = rootEl ? buildLayoutSkeleton(rootEl, win, 0) : null;

  let targetBounds: InspectionPayload['targetBounds'];
  if (selector && rootEl) {
    const rect = rootEl.getBoundingClientRect();
    targetBounds = {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
      devicePixelRatio: win.devicePixelRatio || 1,
    };
  }

  return {
    url: win.location.href,
    title: doc.title,
    viewport: {
      width: win.innerWidth,
      height: win.innerHeight,
    },
    colors: {
      backgrounds: topEntries(bgCounts, 10),
      foregrounds: topEntries(fgCounts, 8),
      borders: topEntries(borderCounts, 6),
    },
    fonts,
    radii: Array.from(radiiSet).slice(0, 8),
    shadows: Array.from(shadowSet).slice(0, 6),
    spacingSamples: Array.from(spacingSet).slice(0, 10),
    layoutSkeleton,
    motion,
    assets,
    targetBounds,
  };
}

function recordColor(map: Map<string, number>, value: string) {
  if (!value || value === 'rgba(0, 0, 0, 0)' || value === 'transparent') return;
  map.set(value, (map.get(value) ?? 0) + 1);
}

function topEntries(map: Map<string, number>, limit: number): string[] {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}

/**
 * Copyright-Safe Asset Guard:
 * Captures ONLY structural metadata (type, dimensions, aspect ratio).
 * Never extracts src URLs, srcset, SVG markup, or path data.
 */
export function collectAssetPlaceholders(
  root: Element | null,
  win: Window,
): AssetPlaceholder[] {
  if (!root) return [];
  const items: AssetPlaceholder[] = [];
  const mediaEls = root.querySelectorAll('img, svg, video, canvas');

  for (const el of Array.from(mediaEls).slice(0, 40)) {
    const rect = el.getBoundingClientRect();
    const w = Math.round(rect.width || Number(el.getAttribute('width')) || 0);
    const h = Math.round(rect.height || Number(el.getAttribute('height')) || 0);
    if (w === 0 && h === 0) continue;

    const tag = el.tagName.toLowerCase();
    const type: AssetPlaceholder['type'] =
      tag === 'img'
        ? 'image'
        : tag === 'svg'
          ? 'svg'
          : tag === 'video'
            ? 'video'
            : 'canvas';

    items.push({
      type,
      width: w,
      height: h,
      aspectRatio: formatAspectRatio(w, h),
    });
  }
  return items;
}

function formatAspectRatio(w: number, h: number): string {
  if (w <= 0 || h <= 0) return 'unknown';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  return `${Math.round(w / d)}:${Math.round(h / d)}`;
}

function buildLayoutSkeleton(el: Element, win: Window, depth: number): LayoutNode | null {
  const style = win.getComputedStyle(el);
  if (style.display === 'none') return null;

  const rect = el.getBoundingClientRect();
  const children: LayoutNode[] = [];
  if (depth < MAX_LAYOUT_DEPTH) {
    for (const child of Array.from(el.children).slice(0, MAX_LAYOUT_CHILDREN)) {
      const node = buildLayoutSkeleton(child, win, depth + 1);
      if (node) children.push(node);
    }
  }

  return {
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute('role') ?? undefined,
    display: style.display,
    flexDirection: style.display.includes('flex') ? style.flexDirection : undefined,
    gridTemplateColumns: style.display.includes('grid')
      ? style.gridTemplateColumns
      : undefined,
    gap: style.gap && style.gap !== 'normal' ? style.gap : undefined,
    bounds: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    children,
  };
}

function collectMotionSummary(doc: Document, win: Window): MotionSummary {
  const activeAnimations: MotionSummary['activeAnimations'] = [];
  if (typeof doc.getAnimations === 'function') {
    for (const anim of doc.getAnimations().slice(0, 20)) {
      const timing = anim.effect?.getComputedTiming?.();
      const rawDuration = timing?.duration;
      const durationMs: number | string =
        typeof rawDuration === 'number' || typeof rawDuration === 'string'
          ? rawDuration
          : rawDuration
            ? String(rawDuration)
            : 'auto';
      activeAnimations.push({
        name: (anim as CSSAnimation).animationName ?? anim.id ?? 'waapi',
        durationMs,
        easing: timing?.easing ?? 'linear',
        playState: anim.playState,
      });
    }
  }

  const keyframeNames = new Set<string>();
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        if (typeof CSSKeyframesRule !== 'undefined' && rule instanceof CSSKeyframesRule) {
          keyframeNames.add(rule.name);
        }
      }
    } catch {
      // Cross-origin stylesheet access blocked by CORS; safely skipped.
    }
  }

  const canvases = doc.querySelectorAll('canvas');
  let hasWebGL = false;
  canvases.forEach((canvas) => {
    try {
      if (
        canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl')
      ) {
        hasWebGL = true;
      }
    } catch {
      // Ignore context probe errors
    }
  });

  const detectedLibraries: string[] = [];
  const winRecord = win as unknown as Record<string, unknown>;
  if (winRecord.gsap) detectedLibraries.push('GSAP');
  if (winRecord.THREE) detectedLibraries.push('Three.js');
  if (winRecord.Lenis || doc.documentElement.classList.contains('lenis')) {
    detectedLibraries.push('Lenis');
  }
  if (doc.querySelector('[data-framer-appear-id], [style*="transform"]')) {
    detectedLibraries.push('Motion/Transform');
  }

  return {
    activeAnimations,
    keyframeNames: Array.from(keyframeNames).slice(0, 20),
    detectedLibraries,
    hasWebGL,
    canvasCount: canvases.length,
  };
}

function extractFontLicenseHints(doc: Document): Map<string, string> {
  const hints = new Map<string, string>();
  const licenseRegex = /(SIL\s*OFL|Open\s*Font\s*License|CC0|CC-BY[^\s*;]*|Apache-2\.0|MIT|FreeCustom)/i;

  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      const href = sheet.href?.toLowerCase() ?? '';
      const isFreeCdn =
        href.includes('fonts.googleapis.com') ||
        href.includes('fontsource') ||
        href.includes('bunny.net/css');

      for (const rule of Array.from(sheet.cssRules)) {
        if (typeof CSSFontFaceRule !== 'undefined' && rule instanceof CSSFontFaceRule) {
          const family = rule.style.getPropertyValue('font-family').replace(/^["']|["']$/g, '').trim();
          if (!family) continue;

          const cssText = rule.cssText;
          const match = cssText.match(licenseRegex);
          if (match) {
            hints.set(family.toLowerCase(), match[1]);
          } else if (isFreeCdn) {
            hints.set(family.toLowerCase(), 'SIL OFL / Open-Source CDN');
          }
        }
      }
    } catch {
      // Cross-origin stylesheet skipped
    }
  }
  return hints;
}

export function captureStyleSnapshot(el: Element, win: Window): Record<string, string> {
  const s = win.getComputedStyle(el);
  return {
    transform: s.transform,
    opacity: s.opacity,
    backgroundColor: s.backgroundColor,
    color: s.color,
    borderColor: s.borderColor,
    boxShadow: s.boxShadow,
    filter: s.filter,
    scale: s.scale,
  };
}
