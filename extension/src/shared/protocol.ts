export interface BridgeRequest {
  id: string;
  action: string;
  payload: Record<string, unknown>;
}

export interface BridgeResponse {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

export interface FontTokenInput {
  family: string;
  generic_hint?: string;
  license_hint?: string;
  weights: string[];
}

export interface AssetPlaceholder {
  type: 'image' | 'svg' | 'video' | 'canvas';
  width: number;
  height: number;
  aspectRatio: string;
}

export interface LayoutNode {
  tag: string;
  role?: string;
  display: string;
  flexDirection?: string;
  gridTemplateColumns?: string;
  gap?: string;
  bounds: { x: number; y: number; width: number; height: number };
  children: LayoutNode[];
}

export interface MotionSummary {
  activeAnimations: Array<{
    name: string;
    durationMs: number | string;
    easing: string;
    playState: string;
  }>;
  keyframeNames: string[];
  detectedLibraries: string[];
  hasWebGL: boolean;
  canvasCount: number;
}

export interface InspectionPayload {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  colors: {
    backgrounds: string[];
    foregrounds: string[];
    borders: string[];
  };
  fonts: FontTokenInput[];
  radii: string[];
  shadows: string[];
  spacingSamples: string[];
  layoutSkeleton: LayoutNode | null;
  motion: MotionSummary;
  assets: AssetPlaceholder[];
  screenshotBase64?: string;
  targetBounds?: { x: number; y: number; width: number; height: number; devicePixelRatio: number };
}

export interface SecurityWarning {
  timestamp: string;
  reason: string;
  target: string;
  count?: number;
}

export interface IsolatedTabInfo {
  tabId: number;
  url: string;
  title: string;
  active: boolean;
}
