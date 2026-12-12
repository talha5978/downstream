import {
    areaFromDischarge,
    celerityAndWidth,
    type ReachRating,
} from "./rating";
import type { RoutingDiagnostics } from "./types";

export function emptyDiagnostics(): RoutingDiagnostics {
    return {
        c0Violations: 0,
        c2Violations: 0,
        substeppedReaches: 0,
        subreachedCount: 0,
    };
}

/**
 * Storage-consistent, mass-conservative variable-parameter Muskingum-Cunge segment router.
 * Tracks physical water volume S_t = L * A(Q_w) and updates S_t via exact discrete continuity:
 *   S_t = S_{t-1} + 0.5 * dt * (I_t + I_{t-1} - O_t - O_{t-1})
 * Uses a cached rating-table bracket hint for O(1) lookups with zero inner-loop allocations.
 */
function routeSegment(
    inflow: Float64Array,
    r: ReachRating,
    segLenM: number,
    dt: number,
    diag?: RoutingDiagnostics,
): Float64Array {
    const n = inflow.length;
    const out = new Float64Array(n);
    const halfDt = 0.5 * dt;
    const invSlopeLen = 1.0 / (r.slope * segLenM);

    const q1 = r.q1;
    const area = r.area;
    const tw = r.topWidth;
    const c1 = r.c1;
    const lastIdx = q1.length - 1;
    const maxLo = lastIdx - 1;
    const manningN = r.manningN;
    const invN = r.invN;
    const q1First = q1[1];
    const q1Max = q1[lastIdx];
    const aFirst = area[1];
    const aMax = area[lastIdx];
    const bFirst = tw[0] > 1.0 ? tw[0] : 1.0;
    const bMax = tw[lastIdx] > 1.0 ? tw[lastIdx] : 1.0;
    const c1First = c1[1];
    const c1Max = c1[lastIdx];

    const qInit = inflow[0];
    out[0] = qInit;
    let storage = segLenM * areaFromDischarge(r, qInit);
    let atInitialSteady = true;

    // Mutable lookup outputs + cached bracket hint (zero allocations)
    let hint = 1;
    let aVal = 0;
    let cVal = 0;
    let bVal = 0;

    const lookup = (qVal: number): void => {
        const q1Val = (qVal > 0 ? qVal : 0) * manningN;
        if (q1Val < q1First && q1First > 0) {
            const ratio = q1Val / q1First;
            aVal = aFirst * Math.pow(ratio, 0.6);
            bVal = bFirst;
            const cRaw =
                c1First * Math.pow(ratio > 1e-4 ? ratio : 1e-4, 0.4) * invN;
            cVal = cRaw < 0.2 ? 0.2 : cRaw > 25.0 ? 25.0 : cRaw;
            return;
        }
        if (q1Val >= q1Max) {
            const ratio = q1Val / (q1Max > 1e-6 ? q1Max : 1e-6);
            aVal = aMax * Math.pow(ratio, 0.6);
            bVal = bMax;
            const cRaw = c1Max * Math.pow(ratio, 0.4) * invN;
            cVal = cRaw < 0.2 ? 0.2 : cRaw > 25.0 ? 25.0 : cRaw;
            return;
        }

        while (hint < maxLo && q1[hint + 1] < q1Val) hint++;
        while (hint > 0 && q1[hint] > q1Val) hint--;

        const span = q1[hint + 1] - q1[hint];
        const frac = span > 0 ? (q1Val - q1[hint]) / span : 0;
        aVal = area[hint] + frac * (area[hint + 1] - area[hint]);
        const bRaw = tw[hint] + frac * (tw[hint + 1] - tw[hint]);
        bVal = bRaw > 1.0 ? bRaw : 1.0;
        const cRaw = (c1[hint] + frac * (c1[hint + 1] - c1[hint])) * invN;
        cVal = cRaw < 0.2 ? 0.2 : cRaw > 25.0 ? 25.0 : cRaw;
    };

    for (let t = 1; t < n; t++) {
        const iCurr = inflow[t];

        // Exact fast path while inflow remains at initial steady baseflow
        if (atInitialSteady) {
            if (iCurr === qInit) {
                out[t] = qInit;
                continue;
            }
            atInitialSteady = false;
        }

        const iPrev = inflow[t - 1];
        const oPrev = out[t - 1];
        const contRhs = storage + halfDt * (iCurr + iPrev - oPrev);

        // 1. Predictor at 3-point reference discharge
        const q0Raw = (iCurr + iPrev + oPrev) / 3.0;
        const q0 = q0Raw > 1e-3 ? q0Raw : 1e-3;
        lookup(q0);
        const k0 = segLenM / cVal;
        const rawX0 = 0.5 * (1.0 - (q0 * invSlopeLen) / (bVal * cVal));
        const x0 = rawX0 < 0.0 ? 0.0 : rawX0 > 0.5 ? 0.5 : rawX0;
        const d0 = k0 * (1.0 - x0) + halfDt;

        let oPred = (contRhs - segLenM * aVal + k0 * (q0 - x0 * iCurr)) / d0;
        if (oPred < 0) oPred = 0;

        // 2. Corrector at weighted storage discharge Q_w = X * I_t + (1 - X) * O_pred
        const qwRaw = x0 * iCurr + (1.0 - x0) * oPred;
        const qw = qwRaw > 1e-3 ? qwRaw : 1e-3;
        lookup(qw);
        const k1 = segLenM / cVal;
        const rawX1 = 0.5 * (1.0 - (qw * invSlopeLen) / (bVal * cVal));
        const x1 = rawX1 < 0.0 ? 0.0 : rawX1 > 0.5 ? 0.5 : rawX1;
        const d1 = k1 * (1.0 - x1) + halfDt;

        if (diag) {
            if (halfDt - k1 * x1 < -1e-9) diag.c0Violations++;
            if (k1 * (1.0 - x1) - halfDt < -1e-9) diag.c2Violations++;
        }

        let qOut = (contRhs - segLenM * aVal + k1 * (qw - x1 * iCurr)) / d1;
        const maxNonNegOut = contRhs / halfDt;
        if (qOut < 0) {
            qOut = 0;
        } else if (qOut > maxNonNegOut) {
            qOut = maxNonNegOut;
        }

        out[t] = qOut;
        storage = contRhs - halfDt * qOut;
        if (storage < 0) storage = 0;
    }

    return out;
}

/**
 * Route an inflow hydrograph through one reach using mass-conservative Muskingum-Cunge.
 * Automatically sub-reaches in space (when 2*K*X > dt) or sub-steps in time (when dt > 2*K*(1-X)).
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

    // Spatial sub-reaching if 2*K*X > dt (prevents C0 < 0)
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

    // Temporal sub-stepping if dt > 2*K*(1-X) (prevents C2 < 0)
    let nTimeSub = 1;
    const maxStableDt = 2.0 * kSeg * Math.max(0.1, 1.0 - xSeg);
    while (dt / nTimeSub > maxStableDt && nTimeSub < 8) {
        nTimeSub *= 2;
    }
    if (diag && nTimeSub > 1) diag.substeppedReaches++;

    let current = inflow;
    if (nTimeSub > 1) {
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

    const out = new Float64Array(inflow.length);
    for (let i = 0; i < inflow.length; i++) {
        out[i] = current[i * nTimeSub];
    }
    return out;
}
