import type { DamType, EnsembleResult, ScenarioInput } from "../engine/types";

const VALID_VALLEYS = new Set([
    "hassanabad-hunza",
    "passu-gojal",
    "deran-ishkoman",
]);

function clamp(val: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, val));
}

export interface ParsedUrlState {
    valleyId?: string;
    scenarioPatch: Partial<ScenarioInput>;
    hasCustomScenario: boolean;
}

/** Read optional scenario overrides from URL query parameters. */
export function parseUrlState(): ParsedUrlState {
    if (typeof window === "undefined") {
        return { scenarioPatch: {}, hasCustomScenario: false };
    }
    const params = new URLSearchParams(window.location.search);
    const patch: Partial<ScenarioInput> = {};
    let hasCustomScenario = false;

    const valleyParam = params.get("valley");
    const valleyId =
        valleyParam && VALID_VALLEYS.has(valleyParam) ? valleyParam : undefined;

    const damParam = params.get("dam");
    if (damParam === "ice" || damParam === "moraine") {
        patch.damType = damParam as DamType;
        hasCustomScenario = true;
    }

    const vParam = Number(params.get("v"));
    if (Number.isFinite(vParam) && vParam >= 0.5 && vParam <= 30) {
        patch.volumeM3 = Math.round(vParam * 1e6);
        hasCustomScenario = true;
    }

    const nParam = Number(params.get("n"));
    if (Number.isFinite(nParam) && nParam >= 0.035 && nParam <= 0.1) {
        patch.manningN = Math.round(nParam * 1000) / 1000;
        hasCustomScenario = true;
    }

    const sigmaParam = Number(params.get("sigma"));
    if (Number.isFinite(sigmaParam) && sigmaParam >= 0 && sigmaParam <= 6) {
        patch.terrainSigmaM = Math.round(sigmaParam * 2) / 2;
        hasCustomScenario = true;
    }

    const q0Param = Number(params.get("q0"));
    if (Number.isFinite(q0Param) && q0Param >= 10 && q0Param <= 150) {
        patch.baseflowM3s = Math.round(q0Param);
        hasCustomScenario = true;
    }

    const runsParam = Number(params.get("runs"));
    if (runsParam === 100 || runsParam === 300 || runsParam === 500) {
        patch.ensembleSize = runsParam;
        hasCustomScenario = true;
    }

    const seedParam = Number(params.get("seed"));
    if (Number.isInteger(seedParam) && seedParam >= 1) {
        patch.seed = clamp(seedParam, 1, 999_999_999);
        hasCustomScenario = true;
    }

    return { valleyId, scenarioPatch: patch, hasCustomScenario };
}

/** Update browser URL query params in-place without adding history entries. */
export function syncUrlState(
    valleyId: string,
    scenario: ScenarioInput,
): string {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams();
    params.set("valley", valleyId);
    params.set("dam", scenario.damType);
    params.set("v", (scenario.volumeM3 / 1e6).toFixed(1));
    params.set("n", scenario.manningN.toFixed(3));
    params.set("sigma", scenario.terrainSigmaM.toFixed(1));
    params.set("q0", String(scenario.baseflowM3s));
    params.set("runs", String(scenario.ensembleSize));
    params.set("seed", String(scenario.seed));

    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", nextUrl);
    return `${window.location.origin}${nextUrl}`;
}

function csvCell(val: string | number | null): string {
    if (val === null || val === undefined) return "";
    const str = String(val);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/** Download village exposure summary as a CSV file. */
export function exportExposureCsv(
    valleyId: string,
    scenario: ScenarioInput,
    result: EnsembleResult,
): void {
    const header = [
        "village",
        "dist_km",
        "pin_hand_m",
        "wave_arrival_p10_min",
        "wave_arrival_p50_min",
        "wave_arrival_p90_min",
        "time_to_peak_p50_min",
        "peak_stage_p50_m",
        "pin_inundation_prob",
        "pin_peak_depth_p50_m",
        "depth_class",
    ];

    const rows = result.villages
        .filter((v) => v.reachId !== null)
        .map((v) => [
            v.name,
            v.distKm !== null ? v.distKm.toFixed(2) : "",
            v.handM !== null ? v.handM.toFixed(1) : "",
            v.waveArrivalMin.p10 !== null
                ? v.waveArrivalMin.p10.toFixed(1)
                : "",
            v.waveArrivalMin.p50 !== null
                ? v.waveArrivalMin.p50.toFixed(1)
                : "",
            v.waveArrivalMin.p90 !== null
                ? v.waveArrivalMin.p90.toFixed(1)
                : "",
            v.timeToPeakMin.p50 !== null ? v.timeToPeakMin.p50.toFixed(1) : "",
            v.peakStageM.p50 !== null ? v.peakStageM.p50.toFixed(2) : "",
            v.inundationProb.toFixed(3),
            v.peakDepthM.p50 !== null ? v.peakDepthM.p50.toFixed(2) : "0.00",
            v.depthClass,
        ]);

    const metaComment = `# Downstream GLOF Scenario | valley=${valleyId} | dam=${scenario.damType} | V=${(scenario.volumeM3 / 1e6).toFixed(1)}Mm3 | n=${scenario.manningN} | sigma=${scenario.terrainSigmaM}m | N=${result.ensembleSize} | seed=${result.seed}`;
    const csv = [
        metaComment,
        header.join(","),
        ...rows.map((r) => r.map(csvCell).join(",")),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `downstream-${valleyId}-${scenario.damType}-${(scenario.volumeM3 / 1e6).toFixed(1)}Mm3-seed${result.seed}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}
