import { DAM_TYPE_PARAMS, empiricalPeakDischarge } from "../engine/hydrograph";
import type { DamType, EnsembleResult, ScenarioInput } from "../engine/types";

export interface ValleyOption {
    id: string;
    label: string;
    subtitle: string;
}

export const VALLEY_OPTIONS: ValleyOption[] = [
    {
        id: "hassanabad-hunza",
        label: "Hassanabad – Hunza",
        subtitle: "Shisper Glacier · 65 km",
    },
    {
        id: "passu-gojal",
        label: "Passu – Gojal",
        subtitle: "Passu Glacier · 24 km",
    },
    {
        id: "deran-ishkoman",
        label: "Deran – Ishkoman",
        subtitle: "Bad Swat / Karambar · 55 km",
    },
];

interface ControlSidebarProps {
    valleyId: string;
    onChangeValley: (id: string) => void;
    scenario: ScenarioInput;
    onChangeScenario: (patch: Partial<ScenarioInput>) => void;
    isDirty: boolean;
    isRunning: boolean;
    onRun: () => void;
    result: EnsembleResult | null;
    stepIdx: number;
    onOpenMethods: () => void;
    onCopyLink: () => void; copiedLink: boolean;
}

export function ControlSidebar({
    valleyId,
    onChangeValley,
    scenario,
    onChangeScenario,
    isDirty,
    isRunning,
    onRun,
    result,
    stepIdx,
    onOpenMethods,
    copiedLink,
    onCopyLink
}: ControlSidebarProps) {
    const estQp = empiricalPeakDischarge(scenario.volumeM3, scenario.damType);

    return (
        <aside className="flex h-full w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-200">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                <div>
                    <h1 className="text-base font-bold tracking-tight text-white">
                        DOWNSTREAM
                    </h1>
                    <p className="text-[11px] text-slate-400">
                        Probabilistic GLOF Routing
                    </p>
                </div>
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        onClick={onCopyLink}
                        title="Copy reproducible scenario link"
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
                    >
                        {copiedLink ? "Copied!" : "Share"}
                    </button>
                    <button
                        type="button"
                        onClick={onOpenMethods}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/50 hover:bg-slate-800"
                    >
                        Methods
                    </button>
                </div>
            </div>

            {/* Scrollable Controls */}
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
                {/* Valley selector */}
                <div>
                    <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                        Target Valley
                    </label>
                    <div className="grid grid-cols-1 gap-1.5">
                        {VALLEY_OPTIONS.map((v) => {
                            const active = v.id === valleyId;
                            return (
                                <button
                                    key={v.id}
                                    type="button"
                                    onClick={() => onChangeValley(v.id)}
                                    className={`rounded-lg border px-3 py-2 text-left transition ${
                                        active
                                            ? "border-cyan-500 bg-cyan-950/40 text-white"
                                            : "border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700"
                                    }`}
                                >
                                    <div className="text-xs font-semibold">
                                        {v.label}
                                    </div>
                                    <div className="text-[10px] text-slate-400">
                                        {v.subtitle}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Dam type */}
                <div>
                    <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                        Dam Breach Mechanism
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                        {(["ice", "moraine"] as DamType[]).map((dt) => {
                            const active = scenario.damType === dt;
                            return (
                                <button
                                    key={dt}
                                    type="button"
                                    onClick={() =>
                                        onChangeScenario({ damType: dt })
                                    }
                                    className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                                        active
                                            ? "border-cyan-500 bg-cyan-950/50 text-cyan-200"
                                            : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                                    }`}
                                >
                                    {dt === "ice"
                                        ? "Ice-Dammed"
                                        : "Moraine-Dammed"}
                                </button>
                            );
                        })}
                    </div>
                    <p className="mt-1 text-[10px] text-slate-500">
                        {DAM_TYPE_PARAMS[scenario.damType].citation}
                    </p>
                </div>

                {/* Breach Volume */}
                <SliderField
                    label="Breach Volume (V)"
                    valueText={`${(scenario.volumeM3 / 1e6).toFixed(1)} M m³`}
                    hint={`Est. median Qp ≈ ${Math.round(estQp).toLocaleString()} m³/s`}
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={scenario.volumeM3 / 1e6}
                    onChange={(val) =>
                        onChangeScenario({ volumeM3: Math.round(val * 1e6) })
                    }
                />

                {/* Manning Roughness */}
                <SliderField
                    label="Channel Roughness (Manning n)"
                    valueText={scenario.manningN.toFixed(3)}
                    hint="0.04 gravel · 0.06 boulder gorge · 0.09 debris"
                    min={0.035}
                    max={0.1}
                    step={0.005}
                    value={scenario.manningN}
                    onChange={(val) => onChangeScenario({ manningN: val })}
                />

                {/* Terrain Uncertainty */}
                <SliderField
                    label="DEM Vertical Uncertainty (σ)"
                    valueText={`±${scenario.terrainSigmaM.toFixed(1)} m`}
                    hint="Copernicus GLO-30 mountain vertical error"
                    min={0}
                    max={6}
                    step={0.5}
                    value={scenario.terrainSigmaM}
                    onChange={(val) => onChangeScenario({ terrainSigmaM: val })}
                />

                {/* Baseflow */}
                <SliderField
                    label="River Baseflow"
                    valueText={`${scenario.baseflowM3s} m³/s`}
                    min={10}
                    max={150}
                    step={5}
                    value={scenario.baseflowM3s}
                    onChange={(val) => onChangeScenario({ baseflowM3s: val })}
                />

                {/* Ensemble size & Seed */}
                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            Ensemble Size
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                            {[100, 300, 500].map((n) => (
                                <button
                                    key={n}
                                    type="button"
                                    onClick={() =>
                                        onChangeScenario({ ensembleSize: n })
                                    }
                                    className={`rounded border py-1 text-[11px] font-medium ${
                                        scenario.ensembleSize === n
                                            ? "border-cyan-500 bg-cyan-950/50 text-cyan-200"
                                            : "border-slate-800 bg-slate-900 text-slate-400"
                                    }`}
                                >
                                    {n}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                            RNG Seed
                        </label>
                        <div className="flex gap-1">
                            <input
                                type="number"
                                value={scenario.seed}
                                onChange={(e) =>
                                    onChangeScenario({
                                        seed: Math.max(
                                            1,
                                            parseInt(e.target.value, 10) || 42,
                                        ),
                                    })
                                }
                                className="w-full rounded border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                            />
                            <button
                                type="button"
                                title="Randomize seed"
                                onClick={() =>
                                    onChangeScenario({
                                        seed:
                                            Math.floor(Math.random() * 99999) +
                                            1,
                                    })
                                }
                                className="rounded border border-slate-800 bg-slate-900 px-2 text-xs text-slate-300 hover:bg-slate-800"
                            >
                                ↻
                            </button>
                        </div>
                    </div>
                </div>

                {/* Outlet Hydrograph Sparkline */}
                {result && (
                    <OutletSparkline
                        hydrograph={result.outletHydrograph}
                        dtS={result.dtS}
                        stepIdx={stepIdx}
                    />
                )}
            </div>

            {/* Sticky Run Button */}
            <div className="border-t border-slate-800 p-3">
                <button
                    type="button"
                    disabled={isRunning}
                    onClick={onRun}
                    className={`w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                        isRunning
                            ? "cursor-wait bg-slate-800 text-slate-400"
                            : isDirty
                              ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400 shadow-lg shadow-cyan-500/20"
                              : "bg-slate-800 text-slate-200 hover:bg-slate-700"
                    }`}
                >
                    {isRunning
                        ? `Running ${scenario.ensembleSize} Monte Carlo runs…`
                        : isDirty
                          ? `Run ${scenario.ensembleSize}-Member Ensemble`
                          : `Re-run Ensemble (${scenario.ensembleSize} runs)`}
                </button>
                {result && !isRunning && (
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                        <span>Seed #{result.seed}</span>
                        <span>
                            Computed in {(result.elapsedMs / 1000).toFixed(2)} s
                        </span>
                    </div>
                )}
            </div>
        </aside>
    );
}

function SliderField(props: {
    label: string;
    valueText: string;
    hint?: string;
    min: number;
    max: number;
    step: number;
    value: number;
    onChange: (val: number) => void;
}) {
    return (
        <div>
            <div className="mb-1 flex items-baseline justify-between">
                <label className="text-xs font-medium text-slate-300">
                    {props.label}
                </label>
                <span className="font-mono text-xs font-semibold text-cyan-300">
                    {props.valueText}
                </span>
            </div>
            <input
                type="range"
                min={props.min}
                max={props.max}
                step={props.step}
                value={props.value}
                onChange={(e) => props.onChange(parseFloat(e.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
            />
            {props.hint && (
                <p className="mt-0.5 text-[10px] text-slate-500">
                    {props.hint}
                </p>
            )}
        </div>
    );
}

function OutletSparkline({
    hydrograph,
    dtS,
    stepIdx,
}: {
    hydrograph: Float32Array;
    dtS: number;
    stepIdx: number;
}) {
    const w = 272;
    const h = 68;
    const n = hydrograph.length;
    let maxQ = 1;
    for (let i = 0; i < n; i++) {
        if (hydrograph[i] > maxQ) maxQ = hydrograph[i];
    }

    // Show first 4 hours (or full if shorter) so the breach triangle is clearly visible
    const displaySteps = Math.min(n, Math.floor((4 * 3600) / dtS) + 1);
    const pts: string[] = [];
    const stride = Math.max(1, Math.floor(displaySteps / 90));
    for (let i = 0; i < displaySteps; i += stride) {
        const x = (i / Math.max(1, displaySteps - 1)) * w;
        const y = h - 4 - (hydrograph[i] / maxQ) * (h - 10);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }

    const cursorX =
        stepIdx < displaySteps
            ? (stepIdx / Math.max(1, displaySteps - 1)) * w
            : null;

    return (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
            <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                <span>Breach Outlet Hydrograph (Median Run)</span>
                <span className="font-mono text-cyan-300">
                    Peak {Math.round(maxQ).toLocaleString()} m³/s
                </span>
            </div>
            <svg
                viewBox={`0 0 ${w} ${h}`}
                className="h-16 w-full overflow-visible"
            >
                <polyline
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.75"
                    points={pts.join(" ")}
                />
                {cursorX !== null && (
                    <line
                        x1={cursorX}
                        x2={cursorX}
                        y1={0}
                        y2={h}
                        stroke="#f59e0b"
                        strokeWidth="1.25"
                        strokeDasharray="3 2"
                    />
                )}
            </svg>
            <div className="flex justify-between text-[9px] text-slate-500">
                <span>T+0h</span>
                <span>T+2h</span>
                <span>T+4h</span>
            </div>
        </div>
    );
}
