import type { CorridorData, EnsembleResult } from "../engine/types";

export type OverlayMode = "probability" | "wave";

/**
 * Render ensemble inundation probability (0..1) into an offscreen canvas.
 * Ramp: translucent sky (5–25%) -> azure (25–50%) -> cobalt (50–80%) -> deep indigo (80–100%).
 */
export function renderProbabilityOverlay(
    ctx: CanvasRenderingContext2D,
    imageData: ImageData,
    corridor: CorridorData,
    cellFloodProb: Float32Array,
): void {
    const data = imageData.data;
    data.fill(0);

    const { count, idx } = corridor;
    for (let c = 0; c < count; c++) {
        const p = cellFloodProb[c];
        if (p < 0.05) continue;

        const off = idx[c] * 4;
        if (p < 0.25) {
            data[off] = 125;
            data[off + 1] = 211;
            data[off + 2] = 252;
            data[off + 3] = 135;
        } else if (p < 0.5) {
            data[off] = 56;
            data[off + 1] = 189;
            data[off + 2] = 248;
            data[off + 3] = 175;
        } else if (p < 0.8) {
            data[off] = 37;
            data[off + 1] = 99;
            data[off + 2] = 235;
            data[off + 3] = 205;
        } else {
            data[off] = 30;
            data[off + 1] = 58;
            data[off + 2] = 138;
            data[off + 3] = 230;
        }
    }

    ctx.putImageData(imageData, 0, 0);
}

/**
 * Render animated flood depth at timestep `stepIdx` for the representative (median-Qp) run.
 * Depth classes match village table badges:
 *   shallow  (0.05–0.5 m):  #38bdf8
 *   moderate (0.5–1.5 m):   #2563eb
 *   deep     (> 1.5 m):     #1e3a8a
 */
export function renderWaveOverlay(
    ctx: CanvasRenderingContext2D,
    imageData: ImageData,
    corridor: CorridorData,
    result: EnsembleResult,
    stepIdx: number,
): void {
    const data = imageData.data;
    data.fill(0);

    const clampedStep = Math.max(0, Math.min(result.numSteps - 1, stepIdx));
    const { numSteps, repStages, repTerrainOffsetM } = result;
    const { count, idx, handDm, reach } = corridor;

    for (let c = 0; c < count; c++) {
        const stage = repStages[reach[c] * numSteps + clampedStep];
        const depth = stage - (handDm[c] * 0.1 + repTerrainOffsetM);
        if (depth <= 0.05) continue;

        const off = idx[c] * 4;
        if (depth < 0.5) {
            data[off] = 56;
            data[off + 1] = 189;
            data[off + 2] = 248;
            data[off + 3] = 165;
        } else if (depth < 1.5) {
            data[off] = 37;
            data[off + 1] = 99;
            data[off + 2] = 235;
            data[off + 3] = 205;
        } else {
            data[off] = 30;
            data[off + 1] = 58;
            data[off + 2] = 138;
            data[off + 3] = 235;
        }
    }

    ctx.putImageData(imageData, 0, 0);
}
