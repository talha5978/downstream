import { celerityAndWidth, type ReachRating } from "./rating";
import type { RoutingDiagnostics } from "./types";

export function emptyDiagnostics(): RoutingDiagnostics {
    return {
        c0Violations: 0,
        c2Violations: 0,
        substeppedReaches: 0,
        subreachedCount: 0,
    };
}

/** Single-pass variable-parameter Muskingum-Cunge over a segment of length segLenM and step dt. */
function routeSegment(
    inflow: Float64Array,
    r: ReachRating,
    segLenM: number,
    dt: number,
    diag?: RoutingDiagnostics,
): Float64Array {
    const n = inflow.length;
    const out = new Float64Array(n);
    out[0] = inflow[0];

    for (let t = 1; t < n; t++) {
        const iCurr = inflow[t];
        const iPrev = inflow[t - 1];
        const oPrev = out[t - 1];

        const q0 = Math.max(1e-3, (iCurr + iPrev + oPrev) / 3.0);
        const { c, b } = celerityAndWidth(r, q0);
        const k = segLenM / c;
        const rawX = 0.5 * (1.0 - q0 / (b * c * r.slope * segLenM));
        const x = Math.min(0.5, Math.max(0.0, rawX));

        const denom = k * (1.0 - x) + 0.5 * dt;
        const c0 = (0.5 * dt - k * x) / denom;
        const c1 = (0.5 * dt + k * x) / denom;
        const c2 = (k * (1.0 - x) - 0.5 * dt) / denom;

        if (diag) {
            if (c0 < -1e-9) diag.c0Violations++;
            if (c2 < -1e-9) diag.c2Violations++;
        }

        const qOut = c0 * iCurr + c1 * iPrev + c2 * oPrev;
        out[t] = qOut > 0 ? qOut : 0;
    }

    return out;
}

/**
 * Route an inflow hydrograph through one reach using Muskingum-Cunge.
 * Checks stability bounds 2*K*X <= dt <= 2*K*(1-X) at peak reference flow:
 * - If Courant number is too large (C2 < 0), sub-steps in time.
 * - If reach is overly long relative to dt (C0 < 0), splits into spatial sub-reaches
 *   so physical diffusion D = Q0 / (2 * B * S) is preserved without numerical dip.
 */
export function routeReach(
    inflow: Float64Array,
    r: ReachRating,
    dt: number,
    diag?: RoutingDiagnostics,
): Float64Array {
    let qPeak = inflow[0];
    for (let i = 1; i < inflow.length; i++) {
        if (inflow[i] > qPeak) qPeak = inflow[i];
    }

    const { c, b } = celerityAndWidth(r, Math.max(1e-3, qPeak));
    const kFull = r.lengthM / c;
    const xFull = Math.min(
        0.5,
        Math.max(0.0, 0.5 * (1.0 - qPeak / (b * c * r.slope * r.lengthM))),
    );

    // Choose spatial sub-reaches if 2*K*X > dt (prevents C0 < 0)
    let nSubReaches = 1;
    if (2.0 * kFull * xFull > dt && xFull > 0) {
        while (nSubReaches < 8) {
            const lenSub = r.lengthM / nSubReaches;
            const kSub = lenSub / c;
            const xSub = Math.min(
                0.5,
                Math.max(0.0, 0.5 * (1.0 - qPeak / (b * c * r.slope * lenSub))),
            );
            if (2.0 * kSub * xSub <= dt) break;
            nSubReaches *= 2;
        }
        if (diag && nSubReaches > 1) diag.subreachedCount++;
    }

    const segLenM = r.lengthM / nSubReaches;
    const kSeg = segLenM / c;
    const xSeg = Math.min(
        0.5,
        Math.max(0.0, 0.5 * (1.0 - qPeak / (b * c * r.slope * segLenM))),
    );

    // Choose temporal sub-steps if dt > 2*K*(1-X) (prevents C2 < 0)
    let nTimeSub = 1;
    const maxStableDt = 2.0 * kSeg * Math.max(0.1, 1.0 - xSeg);
    while (dt / nTimeSub > maxStableDt && nTimeSub < 8) {
        nTimeSub *= 2;
    }
    if (diag && nTimeSub > 1) diag.substeppedReaches++;

    let current = inflow;
    if (nTimeSub > 1) {
        // Linearly upsample inflow onto dt / nTimeSub grid
        const fineLen = (inflow.length - 1) * nTimeSub + 1;
        const fine = new Float64Array(fineLen);
        for (let i = 0; i < inflow.length - 1; i++) {
            const q0 = inflow[i];
            const dq = (inflow[i + 1] - q0) / nTimeSub;
            const base = i * nTimeSub;
            for (let s = 0; s < nTimeSub; s++) {
                fine[base + s] = q0 + dq * s;
            }
        }
        fine[fineLen - 1] = inflow[inflow.length - 1];
        current = fine;
    }

    const dtEff = dt / nTimeSub;
    for (let sr = 0; sr < nSubReaches; sr++) {
        current = routeSegment(current, r, segLenM, dtEff, diag);
    }

    if (nTimeSub === 1) {
        return current;
    }

    // Downsample back to the original dt grid
    const out = new Float64Array(inflow.length);
    for (let i = 0; i < inflow.length; i++) {
        out[i] = current[i * nTimeSub];
    }
    return out;
}
