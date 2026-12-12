import type { Reach } from "./types";

/** Precomputed geometry & Manning table at n = 1 (reused across all Monte Carlo runs). */
export interface UnitReachRating {
    id: number;
    distKm: number;
    lengthM: number;
    slope: number;
    h: Float64Array;
    area: Float64Array;
    topWidth: Float64Array;
    /** Strictly increasing unit-roughness discharge Q1(h) = n * Q(h) */
    q1: Float64Array;
    /** Unit-roughness kinematic celerity c1(h) = dQ1/dA */
    c1: Float64Array;
}

/** Lightweight per-run view scaling UnitReachRating by scalar manningN (zero array allocations). */
export interface ReachRating {
    id: number;
    distKm: number;
    lengthM: number;
    slope: number;
    manningN: number;
    invN: number;
    h: Float64Array;
    area: Float64Array;
    topWidth: Float64Array;
    q1: Float64Array;
    c1: Float64Array;
}

/** Precompute unit-roughness (n = 1) rating table Q1(h) and celerity c1(h) = dQ1/dA. */
export function prepareUnitRating(reach: Reach): UnitReachRating {
    const nLen = reach.h.length;
    const h = Float64Array.from(reach.h);
    const area = Float64Array.from(reach.area);
    const topWidth = Float64Array.from(reach.topWidth);
    const q1 = new Float64Array(nLen);
    const c1 = new Float64Array(nLen);

    const sqrtS = Math.sqrt(Math.max(1e-6, reach.slope));

    for (let i = 0; i < nLen; i++) {
        const hi = h[i];
        const ai = area[i];
        const bi = Math.max(1.0, topWidth[i]);
        if (hi <= 0 || ai <= 0) {
            q1[i] = 0;
        } else {
            const p = bi + 2.0 * hi;
            const r = ai / p;
            q1[i] = ai * Math.pow(r, 2.0 / 3.0) * sqrtS;
        }
        if (i > 0 && q1[i] <= q1[i - 1]) {
            q1[i] = q1[i - 1] + 1e-6;
        }
    }

    for (let i = 0; i < nLen; i++) {
        let dq: number;
        let da: number;
        if (i === 0) {
            dq = q1[1] - q1[0];
            da = Math.max(1e-6, area[1] - area[0]);
        } else if (i === nLen - 1) {
            dq = q1[nLen - 1] - q1[nLen - 2];
            da = Math.max(1e-6, area[nLen - 1] - area[nLen - 2]);
        } else {
            dq = q1[i + 1] - q1[i - 1];
            da = Math.max(1e-6, area[i + 1] - area[i - 1]);
        }
        c1[i] = Math.max(1e-4, dq / da);
    }

    return {
        id: reach.id,
        distKm: reach.distKm,
        lengthM: reach.lengthM,
        slope: reach.slope,
        h,
        area,
        topWidth,
        q1,
        c1,
    };
}

/** Attach a run's Manning n to a precomputed UnitReachRating without copying arrays. */
export function withManningN(
    unit: UnitReachRating,
    manningN: number,
): ReachRating {
    const nSafe = Math.max(1e-4, manningN);
    return {
        id: unit.id,
        distKm: unit.distKm,
        lengthM: unit.lengthM,
        slope: unit.slope,
        manningN: nSafe,
        invN: 1.0 / nSafe,
        h: unit.h,
        area: unit.area,
        topWidth: unit.topWidth,
        q1: unit.q1,
        c1: unit.c1,
    };
}

/** Convenience builder for single-reach usage & tests. */
export function buildReachRating(reach: Reach, manningN: number): ReachRating {
    return withManningN(prepareUnitRating(reach), manningN);
}

/** Binary search on strictly increasing unit-n table q1 for target q1Val = qVal * n. */
function findBracket(
    q1Arr: Float64Array,
    q1Val: number,
): { lo: number; frac: number } {
    const n = q1Arr.length;
    if (q1Val <= q1Arr[0]) return { lo: 0, frac: 0 };
    if (q1Val >= q1Arr[n - 1]) return { lo: n - 2, frac: 1 };

    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1;
        if (q1Arr[mid] <= q1Val) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    const span = q1Arr[lo + 1] - q1Arr[lo];
    const frac = span > 0 ? (q1Val - q1Arr[lo]) / span : 0;
    return { lo, frac };
}

/** Invert Q(h) -> stage h (m) using power-law (log-log) interpolation between rating nodes. */
export function stageFromDischarge(r: ReachRating, qVal: number): number {
    if (qVal <= 0) return 0;
    const q1Val = qVal * r.manningN;
    const n = r.q1.length;

    if (q1Val <= r.q1[1] && r.q1[1] > 0) {
        return r.h[1] * Math.pow(q1Val / r.q1[1], 0.6);
    }
    const q1Max = r.q1[n - 1];
    if (q1Val >= q1Max) {
        return r.h[n - 1] * Math.pow(q1Val / Math.max(1e-6, q1Max), 0.6);
    }

    const { lo, frac } = findBracket(r.q1, q1Val);
    const qLo = r.q1[lo];
    const qHi = r.q1[lo + 1];
    const hLo = r.h[lo];
    const hHi = r.h[lo + 1];

    if (qLo > 0 && qHi > qLo && hLo > 0 && hHi > hLo) {
        const t = Math.log(q1Val / qLo) / Math.log(qHi / qLo);
        return hLo * Math.pow(hHi / hLo, t);
    }
    return hLo + frac * (hHi - hLo);
}

/** Forward lookup Q(h) (m^3/s), exact inverse of stageFromDischarge. */
export function dischargeFromStage(r: ReachRating, hVal: number): number {
    if (hVal <= 0) return 0;
    const n = r.h.length;

    if (hVal <= r.h[1] && r.h[1] > 0) {
        return r.q1[1] * Math.pow(hVal / r.h[1], 5.0 / 3.0) * r.invN;
    }
    const hMax = r.h[n - 1];
    if (hVal >= hMax) {
        return (
            r.q1[n - 1] *
            Math.pow(hVal / Math.max(1e-6, hMax), 5.0 / 3.0) *
            r.invN
        );
    }

    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1;
        if (r.h[mid] <= hVal) lo = mid;
        else hi = mid;
    }

    const hLo = r.h[lo];
    const hHi = r.h[lo + 1];
    const qLo = r.q1[lo];
    const qHi = r.q1[lo + 1];
    if (hLo > 0 && hHi > hLo && qLo > 0 && qHi > qLo) {
        const t = Math.log(hVal / hLo) / Math.log(hHi / hLo);
        return qLo * Math.pow(qHi / qLo, t) * r.invN;
    }
    const frac = hHi > hLo ? (hVal - hLo) / (hHi - hLo) : 0;
    return (qLo + frac * (qHi - qLo)) * r.invN;
}

/** Look up cross-sectional area A(Q) (m^2) for storage-consistent routing. */
export function areaFromDischarge(r: ReachRating, qVal: number): number {
    if (qVal <= 0) return 0;
    const q1Val = qVal * r.manningN;
    const n = r.q1.length;

    if (q1Val < r.q1[1] && r.q1[1] > 0) {
        return r.area[1] * Math.pow(q1Val / r.q1[1], 0.6);
    }
    const q1Max = r.q1[n - 1];
    if (q1Val >= q1Max) {
        return r.area[n - 1] * Math.pow(q1Val / Math.max(1e-6, q1Max), 0.6);
    }
    const { lo, frac } = findBracket(r.q1, q1Val);
    return r.area[lo] + frac * (r.area[lo + 1] - r.area[lo]);
}

/** Look up wave celerity c (m/s) and top width B (m) at reference discharge Q0. */
export function celerityAndWidth(
    r: ReachRating,
    qVal: number,
): { c: number; b: number } {
    const q1Val = Math.max(0, qVal) * r.manningN;
    const n = r.q1.length;

    if (q1Val < r.q1[1] && r.q1[1] > 0) {
        const ratio = q1Val / r.q1[1];
        const b = Math.max(1.0, r.topWidth[0]);
        const cRaw = r.c1[1] * Math.pow(Math.max(1e-4, ratio), 0.4) * r.invN;
        return { c: Math.min(25.0, Math.max(0.2, cRaw)), b };
    }

    const q1Max = r.q1[n - 1];
    if (q1Val >= q1Max) {
        const ratio = q1Val / Math.max(1e-6, q1Max);
        const b = Math.max(1.0, r.topWidth[n - 1]);
        const cRaw = r.c1[n - 1] * Math.pow(ratio, 0.4) * r.invN;
        return { c: Math.min(25.0, Math.max(0.2, cRaw)), b };
    }

    const { lo, frac } = findBracket(r.q1, q1Val);
    const b = Math.max(
        1.0,
        r.topWidth[lo] + frac * (r.topWidth[lo + 1] - r.topWidth[lo]),
    );
    const c1Val = r.c1[lo] + frac * (r.c1[lo + 1] - r.c1[lo]);
    const c = Math.min(25.0, Math.max(0.2, c1Val * r.invN));
    return { c, b };
}
