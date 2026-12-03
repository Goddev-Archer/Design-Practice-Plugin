// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { evalQuadraticBezier } from '../src/background/hover_recorder';
import { runDomInspection } from '../src/content/inspector_core';

describe('Copyright-Safe DOM Inspector', () => {
  it('strips image src and svg markup while retaining structural placeholders', () => {
    document.title = 'Showcase Test';
    document.body.innerHTML = `
      <main style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; background-color: rgb(15, 23, 42); color: rgb(248, 250, 252); font-family: 'Space Grotesk', sans-serif;">
        <img src="https://cdn.example.com/copyrighted-photo.jpg" width="640" height="360" />
        <svg width="32" height="32"><path d="M0 0 L32 32" /></svg>
        <div style="border-radius: 12px; padding-top: 16px;">Card</div>
      </main>
    `;

    const result = runDomInspection(document, window, 'main');
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('copyrighted-photo.jpg');
    expect(serialized).not.toContain('M0 0 L32 32');
    expect(result.assets).toEqual([
      { type: 'image', width: 640, height: 360, aspectRatio: '16:9' },
      { type: 'svg', width: 32, height: 32, aspectRatio: '1:1' },
    ]);
    expect(result.fonts[0]?.family).toBe('Space Grotesk');
    expect(result.radii).toContain('12px');
  });

  it('evaluates 3-point quadratic Bezier curve endpoints and midpoint accurately', () => {
    const p0 = { x: 0, y: 100 };
    const p1 = { x: 50, y: 0 };
    const p2 = { x: 100, y: 100 };
    expect(evalQuadraticBezier(p0, p1, p2, 0)).toEqual({ x: 0, y: 100 });
    expect(evalQuadraticBezier(p0, p1, p2, 0.5)).toEqual({ x: 50, y: 50 });
    expect(evalQuadraticBezier(p0, p1, p2, 1)).toEqual({ x: 100, y: 100 });
  });
});
