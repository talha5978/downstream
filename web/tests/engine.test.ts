import { readFileSync } from "fs";
import path from "path";
import { gunzipSync } from "zlib";
import { describe, expect, it } from "vitest";

import { runEnsemble } from "../src/engine/ensemble";
import { decodeCorridorBuffer } from "../src/engine/exposure";
import { buildBreachHydrograph } from "../src/engine/hydrograph";
import { emptyDiagnostics, routeReach } from "../src/engine/muskingum";
import {
    buildReachRating,
    celerityAndWidth,
    stageFromDischarge,
} from "../src/engine/rating";
import { SeededRNG } from "../src/engine/rng";
import type {
    CorridorData,
    Reach,
    ScenarioInput,
    Village,
} from "../src/engine/types";

/** Helper: build a prismatic rectangular channel reach with width B, slope S, length L. */
function makeRectangularReach(
    id: number,
    widthM: number,
    slope: number,
    lengthM: number,
): Reach {
    const h: number[] = [];
    const area: number[] = [];
    const topWidth: number[] = [];
    for (let i = 0; i <= 160; i++) {
        const hi = i * 0.25;
        h.push(hi);
        area.push(widthM * hi);
        topWidth.push(widthM);
    }
    return {
        id,
        distKm: ((id + 0.5) * lengthM) / 1000,
        lengthM,
        slope,
        bedZ: 2000 - id * lengthM * slope,
        h,
        area,
        topWidth,
    };
}

/** Trapezoidal integral of excess flow (Q - baseflow) over dt. */
function excessVolume(q: Float64Array, baseflow: number, dt: number): number {
    let vol = 0;
    for (let i = 1; i < q.length; i++) {
        vol += 0.5 * (q[i - 1] - baseflow + (q[i] - baseflow)) * dt;
    }
    return vol;
}

describe("Downstream Hydrological Engine Validation (T1, T2, T5–T8)", () => {
    it("T1: Mass conservation within 2% across gentle and steep multi-reach channels", () => {
        const dt = 30;
        const horizonS = 8 * 3600;
        const baseflow = 30;
        const volumeM3 = 5_000_000;

        const hydro = buildBreachHydrograph({
            volumeM3,
            qpM3s: 2500,
            riseFraction: 0.25,
            baseflowM3s: baseflow,
            horizonS,
            dtS: dt,
        });
        const volIn = excessVolume(hydro.q, baseflow, dt);
        expect(Math.abs(volIn - volumeM3) / volumeM3).toBeLessThan(0.005);

        for (const slope of [0.005, 0.05]) {
            const diag = emptyDiagnostics();
            let flow = hydro.q;
            for (let r = 0; r < 20; r++) {
                const reach = makeRectangularReach(r, 120, slope, 500);
                const rating = buildReachRating(reach, 0.06);
                flow = routeReach(flow, rating, dt, diag);
            }
            const volOut = excessVolume(flow, baseflow, dt);
            const relErr = Math.abs(volOut - volIn) / volIn;
            console.log(
                `[T1] slope=${slope}: vol_in=${volIn.toFixed(0)} m3, vol_out=${volOut.toFixed(0)} m3, err=${(relErr * 100).toFixed(3)}%, substeps=${diag.substeppedReaches}, subreaches=${diag.subreachedCount}`,
            );
            expect(relErr).toBeLessThan(0.02);
        }
    });

    it("T2: Routing matches linear diffusive-wave (Hayami) analytic solution", () => {
        // Wide rectangular prismatic channel operating in the weakly nonlinear regime
        const widthM = 200;
        const slope = 0.003;
        const manningN = 0.04;
        const lengthM = 500;
        const nReaches = 30; // 15 km total
        const xTotal = nReaches * lengthM;
        const dt = 90;
        const horizonS = 6 * 3600;
        const nSteps = Math.floor(horizonS / dt) + 1;

        const qBase = 500;
        const dqPeak = 100; // small perturbation around qBase
        const pulseDuration = 3600; // 60 min smooth raised-cosine pulse

        const inflow = new Float64Array(nSteps);
        for (let i = 0; i < nSteps; i++) {
            const t = i * dt;
            const dq =
                t > 0 && t < pulseDuration
                    ? 0.5 *
                      dqPeak *
                      (1 - Math.cos((2 * Math.PI * t) / pulseDuration))
                    : 0;
            inflow[i] = qBase + dq;
        }

        const reach0 = makeRectangularReach(0, widthM, slope, lengthM);
        const rating0 = buildReachRating(reach0, manningN);

        // Numerical Muskingum-Cunge through 30 reaches
        let flow: Float64Array<ArrayBufferLike> = inflow;
        for (let r = 0; r < nReaches; r++) {
            flow = routeReach(flow, rating0, dt);
        }

        // Hayami analytic convolution at xTotal using reference discharge Q0 = qBase + 0.5 * dqPeak
        const qRef = qBase + 0.5 * dqPeak;
        const { c: c0, b: b0 } = celerityAndWidth(rating0, qRef);
        const D = qRef / (2 * b0 * slope);

        // Build discrete Hayami Green's function h(x, t)
        const kernel = new Float64Array(nSteps);
        for (let i = 1; i < nSteps; i++) {
            const t = i * dt;
            const exponent = -((xTotal - c0 * t) ** 2) / (4 * D * t);
            if (exponent > -700) {
                kernel[i] =
                    (xTotal / (2 * Math.sqrt(Math.PI * D * t * t * t))) *
                    Math.exp(exponent);
            }
        }

        const analytic = new Float64Array(nSteps);
        for (let i = 0; i < nSteps; i++) {
            let sum = 0;
            for (let j = 1; j <= i; j++) {
                sum += (inflow[i - j] - qBase) * kernel[j] * dt;
            }
            analytic[i] = qBase + sum;
        }

        let numPeak = 0;
        let numPeakIdx = 0;
        let anaPeak = 0;
        let anaPeakIdx = 0;
        for (let i = 0; i < nSteps; i++) {
            if (flow[i] > numPeak) {
                numPeak = flow[i];
                numPeakIdx = i;
            }
            if (analytic[i] > anaPeak) {
                anaPeak = analytic[i];
                anaPeakIdx = i;
            }
        }

        const numExcess = numPeak - qBase;
        const anaExcess = anaPeak - qBase;
        const peakTimeErr = Math.abs(numPeakIdx - anaPeakIdx) / anaPeakIdx;
        const peakAttenErr = Math.abs(numExcess - anaExcess) / anaExcess;

        console.log(
            `[T2] Hayami vs MC @ 15 km: t_peak num=${((numPeakIdx * dt) / 60).toFixed(1)}m ana=${((anaPeakIdx * dt) / 60).toFixed(1)}m (err ${(peakTimeErr * 100).toFixed(2)}%) | excess_Qp num=${numExcess.toFixed(1)} ana=${anaExcess.toFixed(1)} m3/s (err ${(peakAttenErr * 100).toFixed(2)}%)`,
        );

        expect(peakTimeErr).toBeLessThan(0.05);
        expect(peakAttenErr).toBeLessThan(0.05);
    });

    it("T5: Inverse rating normal depth matches closed-form wide rectangular Manning solution within 1%", () => {
        // Very wide rectangular channel (B = 5000 m) where R = A/P ~= h
        const B = 5000;
        const S = 0.004;
        const n = 0.05;
        const reach = makeRectangularReach(0, B, S, 500);
        const rating = buildReachRating(reach, n);

        for (const qTarget of [200, 1500, 8000, 25000]) {
            const hNumeric = stageFromDischarge(rating, qTarget);
            const hClosedForm = Math.pow(
                (n * qTarget) / (B * Math.sqrt(S)),
                0.6,
            );
            const relErr = Math.abs(hNumeric - hClosedForm) / hClosedForm;
            expect(relErr).toBeLessThan(0.01);
        }
    });

    it("T6: Monotonicity — increasing breach volume V never shrinks the flooded cell set (100 seeds)", () => {
        const reaches: Reach[] = Array.from({ length: 12 }, (_, i) =>
            makeRectangularReach(i, 120, 0.012, 500),
        );
        const villages: Village[] = [
            {
                id: "v1",
                name: "Test Village",
                lon: 74.5,
                lat: 36.3,
                cellIndex: 10,
                reachId: 6,
                hand: 3.0,
            },
        ];

        // Synthetic corridor: 12 reaches x 25 HAND tiers (0 m to 24 m)
        const count = 12 * 25;
        const idx = new Uint32Array(count);
        const handDm = new Uint16Array(count);
        const reach = new Uint16Array(count);
        let k = 0;
        for (let r = 0; r < 12; r++) {
            for (let h = 0; h < 25; h++) {
                idx[k] = k;
                handDm[k] = h * 10;
                reach[k] = r;
                k++;
            }
        }
        const corridor: CorridorData = { count, idx, handDm, reach };

        const rng = new SeededRNG(2026);
        for (let trial = 0; trial < 100; trial++) {
            const seed = 1000 + trial;
            const v1 = rng.uniform(1_000_000, 12_000_000);
            const v2 = v1 * rng.uniform(1.25, 2.0);

            const baseScenario: Omit<ScenarioInput, "volumeM3"> = {
                damType: "moraine",
                manningN: 0.06,
                terrainSigmaM: 2.0,
                baseflowM3s: 25,
                ensembleSize: 8,
                horizonS: 3 * 3600,
                dtS: 30,
                seed,
            };

            const res1 = runEnsemble(reaches, villages, corridor, {
                ...baseScenario,
                volumeM3: v1,
            });
            const res2 = runEnsemble(reaches, villages, corridor, {
                ...baseScenario,
                volumeM3: v2,
            });

            for (let c = 0; c < count; c++) {
                // Any cell flooded under V1 must remain flooded under V2 (prob2 >= prob1)
                if (res1.cellFloodProb[c] > 0) {
                    expect(res2.cellFloodProb[c]).toBeGreaterThanOrEqual(
                        res1.cellFloodProb[c],
                    );
                }
            }
        }
    });

    it("T7 & T8: Real hassanabad-hunza valley — determinism (T8) and ensemble convergence N=300 vs N=2000 (T7)", () => {
        const dataDir = path.resolve(
            import.meta.dirname,
            "../public/data/hassanabad-hunza",
        );
        const reaches: Reach[] = JSON.parse(
            readFileSync(path.join(dataDir, "reaches.json"), "utf-8"),
        );
        const villages: Village[] = JSON.parse(
            readFileSync(path.join(dataDir, "villages.json"), "utf-8"),
        );
        const gzBuf = readFileSync(path.join(dataDir, "corridor.bin.gz"));
        const rawBuf = gunzipSync(gzBuf);
        const arrayBuf = rawBuf.buffer.slice(
            rawBuf.byteOffset,
            rawBuf.byteOffset + rawBuf.byteLength,
        );
        const corridor = decodeCorridorBuffer(arrayBuf);

        const baseScenario: ScenarioInput = {
            volumeM3: 6_200_000,
            damType: "ice",
            manningN: 0.06,
            terrainSigmaM: 2.5,
            baseflowM3s: 40,
            ensembleSize: 300,
            horizonS: 8 * 3600,
            dtS: 30,
            seed: 42,
        };

        // T8: Determinism — same seed produces identical outputs
        const runA = runEnsemble(reaches, villages, corridor, baseScenario);
        const runB = runEnsemble(reaches, villages, corridor, baseScenario);

        expect(runA.qpPercentiles).toEqual(runB.qpPercentiles);
        expect(runA.villages).toEqual(runB.villages);
        expect(Array.from(runA.cellFloodProb)).toEqual(
            Array.from(runB.cellFloodProb),
        );
        expect(Array.from(runA.repStages.slice(0, 200))).toEqual(
            Array.from(runB.repStages.slice(0, 200)),
        );

        // T7: Ensemble convergence — median arrival time at N=300 vs N=2000 within 2%
        const run2000 = runEnsemble(reaches, villages, corridor, {
            ...baseScenario,
            ensembleSize: 2000,
        });

        // Pick a mid-valley snapped village (e.g., Nilt or Mayoon)
        const target =
            runA.villages.find((v) => v.name === "Nilt") ??
            runA.villages.find(
                (v) => v.waveArrivalMin.p50 !== null && (v.distKm ?? 0) > 20,
            );
        expect(target).toBeDefined();

        const target2000 = run2000.villages.find(
            (v) => v.villageId === target!.villageId,
        )!;
        const t300 = target!.waveArrivalMin.p50!;
        const t2000 = target2000.waveArrivalMin.p50!;
        const relDiff = Math.abs(t300 - t2000) / t2000;

        console.log(
            `[T7] hassanabad-hunza (${target!.name} @ ${target!.distKm?.toFixed(1)} km): N=300 p50=${t300.toFixed(2)} min (${runA.elapsedMs} ms) vs N=2000 p50=${t2000.toFixed(2)} min (${run2000.elapsedMs} ms) | diff=${(relDiff * 100).toFixed(2)}%`,
        );
        console.log(
            `[T7] Representative median Qp=${runA.qpPercentiles.p50?.toFixed(0)} m3/s | Hassanabad arrival p50=${runA.villages[0]?.waveArrivalMin.p50?.toFixed(1)} min`,
        );

        expect(relDiff).toBeLessThan(0.02);
    }, 60_000);
});
