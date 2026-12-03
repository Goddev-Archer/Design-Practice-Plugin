# Reference: DomGL Cloth (WebGPU + XPBD + DOM Sync Patterns)

Distilled engineering patterns from the open-source **DomGL Cloth** project (Codrops × Jesper Landberg) for reference when designing tactile, unconventional frontend interfaces.

## Key Architectural Takeaways
1. **Coarse CPU XPBD (`25 × 33`) + GPU Bicubic B-Spline (`SUB = 3`):**
   - Runs zero-allocation `Float32Array` XPBD cloth simulation with structural, shear (`5e-7`), and bend (`2.5e-5`) constraints sorted radially from the pin crown.
   - Uploads only the coarse control grid to a WebGPU storage buffer and evaluates a `4 × 4` cubic B-spline patch with analytic normals directly in WGSL.
2. **Rest-Normalized Wrap Lighting & Procedural Weave:**
   - Normalizes wrapped diffuse lighting against the flat resting normal so flat posters keep exact brand colors while folds show rich 3D shading.
   - Generates micro-weave normal perturbations analytically with `fwidth()`-based moiré suppression and delta Fresnel sheen.
   - Handles backfaces (`dot(n0, eye) < 0`) with flipped normals and 45% luminance desaturation.
3. **Edge-Only Golden-Angle Chromatic Fringe:**
   - Skips post-processing completely in the central 66% of the viewport (`early-out`), applying a 20-tap Vogel spiral chromatic blur only near the top/bottom edges.
4. **Axis-Projected Drag-to-Scroll:**
   - Projects pointer drag along the tilted visual axis `[cos(roll), -sin(roll)]` with slop detection, click-swallowing, and release velocity fling.
5. **KTX2 / Basis Universal Textures + Open-Source Typography:**
   - Streams GPU-compressed `.ktx2` textures via a Basis transcoder worker and pairs `Geist Mono` + `Host Grotesk` (both `SIL OFL 1.1`).
