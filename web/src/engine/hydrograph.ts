import type { DamType } from "./types";

export interface DamTypeParams {
    label: string;
    citation: string;
    /** Default hydrograph rise fraction (tp / T) */
    defaultRiseFraction: number;
    /** Ensemble uniform bounds for rise fraction */
    riseFractionRange: [number, number];
    /** Log-space scatter sigma_ln for Qp empirical relation */
    qpScatterSigmaLn: number;
}

export const DAM_TYPE_PARAMS: Record<DamType, DamTypeParams> = {
    moraine: {
        label: "Moraine-dammed breach",
        citation: "Evans (1986): Qp = 0.72 * V^0.53 (V in m^3)",
        defaultRiseFraction: 0.25,
        riseFractionRange: [0.15, 0.35],
        qpScatterSigmaLn: 0.45,
    },
    ice: {
        label: "Ice-dammed breach",
        citation:
            "Walder & Costa (1996) non-tunnel breach: Qp = 1100 * (V/1e6)^0.44",
        defaultRiseFraction: 0.45,
        riseFractionRange: [0.35, 0.65],
        qpScatterSigmaLn: 0.55,
    },
};

/**
 * Empirical median peak discharge Qp (m^3/s) from breach volume V (m^3) and dam type.
 * - Moraine: Evans (1986), Qp = 0.72 * V^0.53
 * - Ice: Walder & Costa (1996) rapid/non-tunnel ice-dam failure, Qp = 1100 * (V / 1e6)^0.44
 */
export function empiricalPeakDischarge(
    volumeM3: number,
    damType: DamType,
): number {
    const v = Math.max(1e3, volumeM3);
    if (damType === "moraine") {
        return 0.72 * Math.pow(v, 0.53);
    }
    return 1100.0 * Math.pow(v / 1e6, 0.44);
}

export interface BreachHydrograph {
    q: Float64Array;
    qpM3s: number;
    durationS: number;
    timeToPeakS: number;
    breachVolumeM3: number;
}

/**
 * Generate a volume-conserving triangular breach hydrograph + constant baseflow.
 * Total breach duration T = 2 * V / Qp so integral(Q - baseflow) dt == V.
 */
export function buildBreachHydrograph(params: {
    volumeM3: number;
    qpM3s: number;
    riseFraction: number;
    baseflowM3s: number;
    horizonS: number;
    dtS: number;
}): BreachHydrograph {
    const { volumeM3, qpM3s, baseflowM3s, horizonS, dtS } = params;
    const rf = Math.min(0.85, Math.max(0.05, params.riseFraction));
    const numSteps = Math.floor(horizonS / dtS) + 1;
    const q = new Float64Array(numSteps);

    const durationS = (2.0 * volumeM3) / Math.max(1e-6, qpM3s);
    const tp = rf * durationS;
    const td = Math.max(1e-6, durationS - tp);

    // Sample triangular pulse and rescale exact discrete integral to preserve volume V
    const pulse = new Float64Array(numSteps);
    let integral = 0.0;
    for (let i = 0; i < numSteps; i++) {
        const t = i * dtS;
        let val = 0.0;
        if (t > 0 && t < durationS) {
            if (t <= tp) {
                val = qpM3s * (t / Math.max(1e-6, tp));
            } else {
                val = qpM3s * Math.max(0.0, (durationS - t) / td);
            }
        }
        pulse[i] = val;
        if (i > 0) {
            integral += 0.5 * (pulse[i - 1] + pulse[i]) * dtS;
        }
    }

    // Only normalize if the breach finishes within the simulation horizon
    const scale =
        durationS <= horizonS && integral > 0 ? volumeM3 / integral : 1.0;
    for (let i = 0; i < numSteps; i++) {
        q[i] = baseflowM3s + pulse[i] * scale;
    }

    return {
        q,
        qpM3s: qpM3s * scale,
        durationS,
        timeToPeakS: tp,
        breachVolumeM3: integral * scale,
    };
}
