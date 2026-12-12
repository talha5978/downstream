import {
    computeCellFloodProbability,
    createVillageAccumulators,
    finalizeVillageExposures,
    toTriplet,
} from "./exposure";
import {
    buildBreachHydrograph,
    DAM_TYPE_PARAMS,
    empiricalPeakDischarge,
} from "./hydrograph";
import { emptyDiagnostics, routeReach } from "./muskingum";
import {
    dischargeFromStage,
    prepareUnitRating,
    stageFromDischarge,
    withManningN,
} from "./rating";
import { SeededRNG } from "./rng";
import type {
    CorridorData,
    EnsembleResult,
    Reach,
    ScenarioInput,
    Village,
} from "./types";

interface SampledRunParams {
    volumeM3: number;
    qpM3s: number;
    manningN: number;
    riseFraction: number;
    terrainOffsetM: number;
    villageOffsetsM: Float64Array;
}

/** Generate N reproducible parameter draws using antithetic pairs for sharper median convergence. */
function sampleEnsembleParams(
    scenario: ScenarioInput,
    numVillages: number,
): SampledRunParams[] {
    const rng = new SeededRNG(scenario.seed);
    const damCfg = DAM_TYPE_PARAMS[scenario.damType];
    const nRuns = Math.max(1, Math.round(scenario.ensembleSize));

    // CV ~ 25% on breach volume -> sigma_ln = sqrt(ln(1 + 0.25^2)) ~= 0.246
    const sigmaLnV = 0.246;
    const sigmaLnQp = damCfg.qpScatterSigmaLn;

    // Center triangular roughness around user's selected Manning n
    const nMode = Math.min(0.1, Math.max(0.035, scenario.manningN));
    const nMin = Math.max(0.03, nMode * 0.67);
    const nMax = Math.min(0.12, nMode * 1.5);

    const [rfMin, rfMax] =
        scenario.riseFraction !== undefined
            ? [
                  Math.max(0.08, scenario.riseFraction - 0.08),
                  Math.min(0.8, scenario.riseFraction + 0.08),
              ]
            : damCfg.riseFractionRange;

    const sigmaTerrain = Math.max(0, scenario.terrainSigmaM);
    const sigmaVillageLocal = sigmaTerrain * 0.25;

    const invTriangular = (
        u: number,
        min: number,
        mode: number,
        max: number,
    ): number => {
        if (max <= min) return min;
        const m = Math.min(max, Math.max(min, mode));
        const fc = (m - min) / (max - min);
        return u < fc
            ? min + Math.sqrt(u * (max - min) * (m - min))
            : max - Math.sqrt((1 - u) * (max - min) * (max - m));
    };

    const runs: SampledRunParams[] = new Array(nRuns);

    for (let i = 0; i < nRuns; i += 2) {
        const zV = rng.normal(0, 1);
        const zQp = rng.normal(0, 1);
        const uN = rng.next();
        const uRf = rng.next();
        const zDelta = rng.normal(0, 1);

        const vOffA = new Float64Array(numVillages);
        const vOffB = new Float64Array(numVillages);
        for (let v = 0; v < numVillages; v++) {
            const zv = rng.normal(0, 1);
            vOffA[v] = zv * sigmaVillageLocal;
            vOffB[v] = -zv * sigmaVillageLocal;
        }

        const buildOne = (
            sign: 1 | -1,
            vOff: Float64Array,
        ): SampledRunParams => {
            const vol = scenario.volumeM3 * Math.exp(sign * sigmaLnV * zV);
            const qpBase = empiricalPeakDischarge(vol, scenario.damType);
            const qp = qpBase * Math.exp(sign * sigmaLnQp * zQp);
            const u1 = sign === 1 ? uN : 1 - uN;
            const u2 = sign === 1 ? uRf : 1 - uRf;
            const manningN = invTriangular(u1, nMin, nMode, nMax);
            const riseFraction = rfMin + (rfMax - rfMin) * u2;
            const terrainOffsetM = sign * sigmaTerrain * zDelta;
            return {
                volumeM3: vol,
                qpM3s: qp,
                manningN,
                riseFraction,
                terrainOffsetM,
                villageOffsetsM: vOff,
            };
        };

        runs[i] = buildOne(1, vOffA);
        if (i + 1 < nRuns) {
            runs[i + 1] = buildOne(-1, vOffB);
        }
    }

    return runs;
}

/**
 * Execute the full Monte Carlo GLOF routing & exposure ensemble.
 * Pure, deterministic, and safe to run inside a Web Worker or Node/Vitest.
 */
export function runEnsemble(
    reaches: Reach[],
    villages: Village[],
    corridor: CorridorData,
    scenario: ScenarioInput,
): EnsembleResult {
    const t0 = performance.now();
    const nReaches = reaches.length;
    const nRuns = Math.max(1, Math.round(scenario.ensembleSize));
    const dtS = scenario.dtS;
    const numSteps = Math.floor(scenario.horizonS / dtS) + 1;

    const sampledRuns = sampleEnsembleParams(scenario, villages.length);
    const diag = emptyDiagnostics();
    const unitRatings = reaches.map((reach) => prepareUnitRating(reach));

    // Map reachId -> list of village indices snapped to that reach
    const villagesByReach: number[][] = Array.from(
        { length: nReaches },
        () => [],
    );
    for (let vi = 0; vi < villages.length; vi++) {
        const rid = villages[vi].reachId;
        if (rid !== null && rid >= 0 && rid < nReaches) {
            villagesByReach[rid].push(vi);
        }
    }

    const villageAcc = createVillageAccumulators(villages, reaches);
    // Reach-major layout [reachId * nRuns + runIdx] for cache-friendly probability pass
    const reachPeakStages = new Float32Array(nReaches * nRuns);
    const runTerrainOffsets = new Float32Array(nRuns);
    const sampledQps: number[] = new Array(nRuns);

    for (let runIdx = 0; runIdx < nRuns; runIdx++) {
        const p = sampledRuns[runIdx];
        runTerrainOffsets[runIdx] = p.terrainOffsetM;

        const hydro = buildBreachHydrograph({
            volumeM3: p.volumeM3,
            qpM3s: p.qpM3s,
            riseFraction: p.riseFraction,
            baseflowM3s: scenario.baseflowM3s,
            horizonS: scenario.horizonS,
            dtS,
        });
        sampledQps[runIdx] = hydro.qpM3s;

        let flow: Float64Array = hydro.q;

        for (let r = 0; r < nReaches; r++) {
            const rating = withManningN(unitRatings[r], p.manningN);
            flow = routeReach(flow, rating, dtS, diag);

            // Peak discharge & peak time in this reach
            let qPeak = flow[0];
            let tPeakIdx = 0;
            for (let t = 1; t < numSteps; t++) {
                if (flow[t] > qPeak) {
                    qPeak = flow[t];
                    tPeakIdx = t;
                }
            }
            const peakStage = stageFromDischarge(rating, qPeak);
            reachPeakStages[r * nRuns + runIdx] = peakStage;

            // Record village metrics only on reaches that contain villages
            const vIndices = villagesByReach[r];
            if (vIndices.length > 0) {
                const baseStage = stageFromDischarge(
                    rating,
                    scenario.baseflowM3s,
                );
                
                const qWaveThreshold = dischargeFromStage(
                    rating,
                    baseStage + 0.5,
                );

                // First timestep where river stage rises > 0.5 m above baseflow
                let waveArrIdx = -1;
                for (let t = 1; t < numSteps; t++) {
                    if (flow[t] >= qWaveThreshold) {
                        waveArrIdx = t;
                        break;
                    }
                }

                const tPeakMin = (tPeakIdx * dtS) / 60.0;
                const waveArrMin =
                    waveArrIdx >= 0 ? (waveArrIdx * dtS) / 60.0 : null;

                for (let k = 0; k < vIndices.length; k++) {
                    const vi = vIndices[k];
                    const acc = villageAcc[vi];
                    acc.peakStagesM.push(peakStage);
                    acc.timesToPeakMin.push(tPeakMin);
                    if (waveArrMin !== null) {
                        acc.waveArrivalsMin.push(waveArrMin);
                    }

                    const handM = villages[vi].hand;
                    if (handM !== null) {
                        const effGround =
                            handM + p.terrainOffsetM + p.villageOffsetsM[vi];
                        const depth = Math.max(0, peakStage - effGround);
                        acc.peakDepthsM.push(depth);

                        if (depth > 0.01) {
                            acc.inundatedRuns++;
                            const qGroundThreshold = dischargeFromStage(
                                rating,
                                effGround,
                            );
                            for (let t = 1; t < numSteps; t++) {
                                if (flow[t] > qGroundThreshold) {
                                    acc.inundationArrivalsMin.push(
                                        (t * dtS) / 60.0,
                                    );
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Pick representative run closest to median Qp and replay once to capture full animation series
    const qpPercentiles = toTriplet(sampledQps);
    const targetQp = qpPercentiles.p50 ?? sampledQps[0];
    let repIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < nRuns; i++) {
        const diff = Math.abs(sampledQps[i] - targetQp);
        if (diff < bestDiff) {
            bestDiff = diff;
            repIdx = i;
        }
    }

    const repParams = sampledRuns[repIdx];
    const repHydro = buildBreachHydrograph({
        volumeM3: repParams.volumeM3,
        qpM3s: repParams.qpM3s,
        riseFraction: repParams.riseFraction,
        baseflowM3s: scenario.baseflowM3s,
        horizonS: scenario.horizonS,
        dtS,
    });

    const outletHydrograph = Float32Array.from(repHydro.q);
    const repStages = new Float32Array(nReaches * numSteps);
    let repFlow: Float64Array = repHydro.q;

    for (let r = 0; r < nReaches; r++) {
        const rating = withManningN(unitRatings[r], repParams.manningN);
        repFlow = routeReach(repFlow, rating, dtS);
        const rowOff = r * numSteps;
        for (let t = 0; t < numSteps; t++) {
            repStages[rowOff + t] = stageFromDischarge(rating, repFlow[t]);
        }
    }

    // Median peak stage per reach
    const medianPeakStages = new Float32Array(nReaches);
    const scratch = new Float32Array(nRuns);
    for (let r = 0; r < nReaches; r++) {
        const off = r * nRuns;
        for (let i = 0; i < nRuns; i++) {
            scratch[i] = reachPeakStages[off + i];
        }
        scratch.sort();
        const mid = (nRuns - 1) * 0.5;
        const lo = Math.floor(mid);
        const hi = Math.ceil(mid);
        medianPeakStages[r] = 0.5 * (scratch[lo] + scratch[hi]);
    }

    const cellFloodProb = computeCellFloodProbability(
        corridor,
        reachPeakStages,
        runTerrainOffsets,
        nRuns,
    );

    const villageExposures = finalizeVillageExposures(villageAcc, nRuns);

    return {
        seed: scenario.seed,
        ensembleSize: nRuns,
        dtS,
        numSteps,
        qpPercentiles,
        outletHydrograph,
        repStages,
        repTerrainOffsetM: repParams.terrainOffsetM,
        medianPeakStages,
        cellFloodProb,
        villages: villageExposures,
        diagnostics: diag,
        elapsedMs: Math.round(performance.now() - t0),
    };
}
