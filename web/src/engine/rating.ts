import type { Reach } from "./types";

export interface ReachRating {
    id: number;
    distKm: number;
    lengthM: number;
    slope: number;
    manningN: number;
    h: Float64Array;
    area: Float64Array;
    topWidth: Float64Array;
    /** Strictly increasing Manning discharge Q(h) (m^3/s) */
    q: Float64Array;
    /** Kinematic wave celerity dQ/dA at each stage grid node (m/s) */
    celerity: Float64Array;
}

/**
 * Build a per-run Manning rating table Q(h) and celerity c(h) = dQ/dA for a reach.
 * Wetted perimeter approximation: P(h) = B(h) + 2*h (documented in METHODS.md).
 */
export function buildReachRating(reach: Reach, manningN: number): ReachRating {
    const nLen = reach.h.length;
    const h = Float64Array.from(reach.h);
    const area = Float64Array.from(reach.area);
    const topWidth = Float64Array.from(reach.topWidth);
    const q = new Float64Array(nLen);
    const celerity = new Float64Array(nLen);

    const sqrtS = Math.sqrt(Math.max(1e-6, reach.slope));
    const invN = 1.0 / Math.max(1e-4, manningN);

    for (let i = 0; i < nLen; i++) {
        const hi = h[i];
        const ai = area[i];
        const bi = Math.max(1.0, topWidth[i]);
        if (hi <= 0 || ai <= 0) {
            q[i] = 0;
        } else {
            const p = bi + 2.0 * hi;
            const r = ai / p;
            q[i] = invN * ai * Math.pow(r, 2.0 / 3.0) * sqrtS;
        }
        // Enforce strict monotonicity for safe binary-search inversion
        if (i > 0 && q[i] <= q[i - 1]) {
            q[i] = q[i - 1] + 1e-6;
        }
    }

    // Central-difference celerity c = dQ/dA, clamped to physically sensible bounds
    for (let i = 0; i < nLen; i++) {
        let dq: number;
        let da: number;
        if (i === 0) {
            dq = q[1] - q[0];
            da = Math.max(1e-6, area[1] - area[0]);
        } else if (i === nLen - 1) {
            dq = q[nLen - 1] - q[nLen - 2];
            da = Math.max(1e-6, area[nLen - 1] - area[nLen - 2]);
        } else {
            dq = q[i + 1] - q[i - 1];
            da = Math.max(1e-6, area[i + 1] - area[i - 1]);
        }
        const rawC = dq / da;
        celerity[i] = Math.min(25.0, Math.max(0.2, rawC));
    }

    return {
        id: reach.id,
        distKm: reach.distKm,
        lengthM: reach.lengthM,
        slope: reach.slope,
        manningN,
        h,
        area,
        topWidth,
        q,
        celerity,
    };
}

/** Binary search on strictly increasing rating.q to find bracketing interval [lo, lo+1]. */
function findBracket(
    qArr: Float64Array,
    qVal: number,
): { lo: number; frac: number } {
    const n = qArr.length;
    if (qVal <= qArr[0]) return { lo: 0, frac: 0 };
    if (qVal >= qArr[n - 1]) return { lo: n - 2, frac: 1 };

    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1;
        if (qArr[mid] <= qVal) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    const span = qArr[lo + 1] - qArr[lo];
    const frac = span > 0 ? (qVal - qArr[lo]) / span : 0;
    return { lo, frac };
}

/** Invert Q(h) -> stage h (m) with power-law extrapolation if Q exceeds table max. */
export function stageFromDischarge(r: ReachRating, qVal: number): number {
    if (qVal <= 0) return 0;
    const n = r.q.length;
    const qMax = r.q[n - 1];
    if (qVal >= qMax) {
        // Smooth Manning wide-channel extrapolation above table max (Q ~ h^(5/3))
        return r.h[n - 1] * Math.pow(qVal / Math.max(1e-6, qMax), 0.6);
    }
    const { lo, frac } = findBracket(r.q, qVal);
    return r.h[lo] + frac * (r.h[lo + 1] - r.h[lo]);
}

/** Look up wave celerity c (m/s) and top width B (m) at reference discharge Q0. */
export function celerityAndWidth(
    r: ReachRating,
    qVal: number,
): { c: number; b: number } {
    const qClamped = Math.max(0, qVal);
    const { lo, frac } = findBracket(r.q, qClamped);
    const c = r.celerity[lo] + frac * (r.celerity[lo + 1] - r.celerity[lo]);
    const b = r.topWidth[lo] + frac * (r.topWidth[lo + 1] - r.topWidth[lo]);
    return {
        c: Math.max(0.2, c),
        b: Math.max(1.0, b),
    };
}
