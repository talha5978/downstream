import type { EnsembleResult, VillageExposure } from "../engine/types";

interface VillageTableProps {
    result: EnsembleResult | null;
    selectedVillageId: string | null;
    onSelectVillage: (id: string | null) => void;
    onExportCsv: () => void;
    stepIdx: number;
    isRunning: boolean;
}

function fmtMin(val: number | null): string {
    if (val === null || !Number.isFinite(val)) return "—";
    if (val < 60) return `${Math.round(val)}m`;
    const h = Math.floor(val / 60);
    const m = Math.round(val % 60);
    return `${h}h ${String(m).padStart(2, "0")}m`;
}

function StatusBadge({ v }: { v: VillageExposure }) {
    if (v.reachId === null) {
        return (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                Outside corridor
            </span>
        );
    }
    if (v.inundationProb >= 0.05) {
        const pct = Math.round(v.inundationProb * 100);
        const cls =
            v.depthClass === "deep"
                ? "bg-red-500/20 text-red-300 border-red-500/40"
                : v.depthClass === "moderate"
                  ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                  : "bg-sky-500/20 text-sky-300 border-sky-500/40";
        return (
            <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}
            >
                {pct}% ·{" "}
                {v.peakDepthM.p50 !== null
                    ? `${v.peakDepthM.p50.toFixed(1)}m`
                    : v.depthClass}
            </span>
        );
    }
    return (
        <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
            Terrace +{v.handM?.toFixed(0)}m
        </span>
    );
}

export function VillageTable({
    result,
    selectedVillageId,
    onSelectVillage,
    onExportCsv,
    stepIdx,
    isRunning,
}: VillageTableProps) {
    const snapped = result?.villages.filter((v) => v.reachId !== null) ?? [];
    const outsideCount = (result?.villages.length ?? 0) - snapped.length;
    const inundatedCount = snapped.filter(
        (v) => v.inundationProb >= 0.1,
    ).length;
    const selectedVillage =
        snapped.find((v) => v.villageId === selectedVillageId) ?? null;

    return (
        <aside className="flex h-full w-97.5 shrink-0 flex-col border-l border-slate-800 bg-slate-950 text-slate-200">
            {/* Summary KPIs */}
            <div className="border-b border-slate-800 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
                        Downstream Exposure
                    </h2>
                    <div className="flex items-center gap-1.5">
                        {result && (
                            <>
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                    N = {result.ensembleSize}
                                </span>
                                <button
                                    type="button"
                                    onClick={onExportCsv}
                                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
                                >
                                    Export CSV
                                </button>
                            </>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                    <KpiCard
                        label="Median Peak Qp"
                        value={
                            result?.qpPercentiles.p50
                                ? `${Math.round(result.qpPercentiles.p50).toLocaleString()}`
                                : "—"
                        }
                        sub={
                            result?.qpPercentiles.p10 &&
                            result.qpPercentiles.p90
                                ? `${Math.round(result.qpPercentiles.p10)}–${Math.round(result.qpPercentiles.p90)} m³/s`
                                : "p10–p90 m³/s"
                        }
                    />
                    <KpiCard
                        label="Corridor Pins"
                        value={result ? `${snapped.length}` : "—"}
                        sub={
                            outsideCount > 0
                                ? `+${outsideCount} perched`
                                : "snapped OSM"
                        }
                    />
                    <KpiCard
                        label="Direct Pin Hit"
                        value={result ? `${inundatedCount}` : "—"}
                        sub="≥10% flood prob"
                    />
                </div>
            </div>

            {/* Selected Village Reach Stage vs HAND Mini Chart */}
            {result && selectedVillage && selectedVillage.reachId !== null && (
                <VillageStageChart
                    village={selectedVillage}
                    result={result}
                    stepIdx={stepIdx}
                    onClose={() => onSelectVillage(null)}
                />
            )}

            {/* Village list */}
            <div className="flex-1 overflow-y-auto">
                {!result ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                        {isRunning
                            ? "Computing ensemble…"
                            : "No simulation results yet."}
                    </div>
                ) : snapped.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                        No OSM settlements snapped inside the 40 m HAND
                        corridor.
                    </div>
                ) : (
                    <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-900/95 text-[10px] font-semibold tracking-wider text-slate-400 uppercase backdrop-blur">
                            <tr>
                                <th className="px-3 py-2">Settlement</th>
                                <th className="px-2 py-2">
                                    Riverfront Wave
                                    <br />
                                    <span className="font-normal text-slate-500">
                                        p50 (p10–p90)
                                    </span>
                                </th>
                                <th className="px-2 py-2 text-right">
                                    Peak Stage
                                </th>
                                <th className="px-3 py-2 text-right">
                                    Pin Status
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                            {snapped.map((v) => {
                                const selected =
                                    v.villageId === selectedVillageId;
                                return (
                                    <tr
                                        key={v.villageId}
                                        onClick={() =>
                                            onSelectVillage(
                                                selected ? null : v.villageId,
                                            )
                                        }
                                        className={`cursor-pointer transition ${
                                            selected
                                                ? "bg-cyan-950/50"
                                                : "hover:bg-slate-900/80"
                                        }`}
                                    >
                                        <td className="px-3 py-2.5">
                                            <div className="font-medium text-slate-100">
                                                {v.name}
                                            </div>
                                            <div className="text-[10px] text-slate-500">
                                                {v.distKm !== null
                                                    ? `${v.distKm.toFixed(1)} km`
                                                    : ""}
                                            </div>
                                        </td>
                                        <td className="px-2 py-2.5 font-mono">
                                            <div className="font-semibold text-cyan-300">
                                                {fmtMin(v.waveArrivalMin.p50)}
                                            </div>
                                            <div className="text-[10px] text-slate-500">
                                                {fmtMin(v.waveArrivalMin.p10)}–
                                                {fmtMin(v.waveArrivalMin.p90)}
                                            </div>
                                        </td>
                                        <td className="px-2 py-2.5 text-right font-mono text-slate-200">
                                            {v.peakStageM.p50 !== null
                                                ? `${v.peakStageM.p50.toFixed(1)} m`
                                                : "—"}
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                            <StatusBadge v={v} />
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Footer note on terrace vs riverfront */}
            <div className="border-t border-slate-800 bg-slate-900/40 px-3.5 py-2 text-[10px] leading-relaxed text-slate-400">
                <strong className="text-slate-300">Riverfront Wave</strong> =
                arrival of &gt;0.5 m river rise at the village&apos;s reach
                (bridges, KKH road, valley floor).{" "}
                <strong className="text-slate-300">Terrace +Xm</strong> = OSM
                village center sits high on a river terrace above modeled
                clear-water stage.
            </div>
        </aside>
    );
}

function VillageStageChart({
    village,
    result,
    stepIdx,
    onClose,
}: {
    village: VillageExposure;
    result: EnsembleResult;
    stepIdx: number;
    onClose: () => void;
}) {
    const reachId = village.reachId!;
    const { numSteps, dtS, repStages, repTerrainOffsetM } = result;
    const rowOff = reachId * numSteps;

    let maxStage = 1;
    for (let t = 0; t < numSteps; t++) {
        const s = repStages[rowOff + t];
        if (s > maxStage) maxStage = s;
    }

    const effHand =
        village.handM !== null
            ? Math.max(0, village.handM + repTerrainOffsetM)
            : null;
    const showHandLine = effHand !== null && effHand <= maxStage * 2.2;
    const yMax = Math.max(
        maxStage * 1.15,
        showHandLine && effHand !== null ? effHand * 1.15 : 0,
        2,
    );

    const w = 330;
    const h = 84;
    const padL = 26;
    const padR = 8;
    const padT = 8;
    const padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const toX = (t: number) => padL + (t / Math.max(1, numSteps - 1)) * plotW;
    const toY = (stage: number) =>
        padT + plotH - (Math.min(stage, yMax) / yMax) * plotH;

    const stride = Math.max(1, Math.floor(numSteps / 110));
    const pts: string[] = [];
    for (let t = 0; t < numSteps; t += stride) {
        pts.push(
            `${toX(t).toFixed(1)},${toY(repStages[rowOff + t]).toFixed(1)}`,
        );
    }
    const lastT = numSteps - 1;
    pts.push(
        `${toX(lastT).toFixed(1)},${toY(repStages[rowOff + lastT]).toFixed(1)}`,
    );

    const areaPts = `${padL},${padT + plotH} ${pts.join(" ")} ${toX(lastT).toFixed(1)},${padT + plotH}`;

    const clampedStep = Math.max(0, Math.min(lastT, stepIdx));
    const curStage = repStages[rowOff + clampedStep];
    const cursorX = toX(clampedStep);
    const totalHours = Math.round(((numSteps - 1) * dtS) / 3600);

    return (
        <div className="border-b border-slate-800 bg-slate-900/70 px-3.5 py-2.5">
            <div className="mb-1.5 flex items-start justify-between gap-2">
                <div>
                    <div className="text-xs font-semibold text-white">
                        {village.name}{" "}
                        <span className="font-normal text-slate-400">
                            · {village.distKm?.toFixed(1)} km downstream
                        </span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                        Median-run river stage{" "}
                        <span className="font-mono text-cyan-300">
                            {curStage.toFixed(1)} m
                        </span>{" "}
                        (peak{" "}
                        <span className="font-mono text-slate-200">
                            {maxStage.toFixed(1)} m
                        </span>
                        )
                        {village.handM !== null && (
                            <>
                                {" "}
                                · Pin HAND{" "}
                                <span className="font-mono text-rose-300">
                                    +{village.handM.toFixed(1)} m
                                </span>
                            </>
                        )}
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close village hydrograph"
                    className="rounded px-1.5 py-0.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                    ×
                </button>
            </div>

            <svg viewBox={`0 0 ${w} ${h}`} className="h-22 w-full">
                {/* Horizontal gridlines */}
                {[0, 0.5, 1].map((frac) => {
                    const val = yMax * frac;
                    const y = toY(val);
                    return (
                        <g key={frac}>
                            <line
                                x1={padL}
                                x2={w - padR}
                                y1={y}
                                y2={y}
                                stroke="#1e293b"
                                strokeWidth="1"
                            />
                            <text
                                x={padL - 4}
                                y={y + 3}
                                textAnchor="end"
                                fontSize="8"
                                fill="#64748b"
                                fontFamily="monospace"
                            >
                                {val.toFixed(0)}m
                            </text>
                        </g>
                    );
                })}

                {/* Filled stage hydrograph */}
                <polygon points={areaPts} fill="rgba(56, 189, 248, 0.16)" />
                <polyline
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.75"
                    points={pts.join(" ")}
                />

                {/* Village HAND elevation line if within plot scale */}
                {showHandLine && effHand !== null && (
                    <g>
                        <line
                            x1={padL}
                            x2={w - padR}
                            y1={toY(effHand)}
                            y2={toY(effHand)}
                            stroke="#fb7185"
                            strokeWidth="1.2"
                            strokeDasharray="4 3"
                        />
                        <text
                            x={w - padR - 2}
                            y={Math.max(padT + 8, toY(effHand) - 3)}
                            textAnchor="end"
                            fontSize="8"
                            fill="#fda4af"
                        >
                            Pin elev ({effHand.toFixed(1)}m)
                        </text>
                    </g>
                )}

                {/* Playback cursor */}
                <line
                    x1={cursorX}
                    x2={cursorX}
                    y1={padT}
                    y2={padT + plotH}
                    stroke="#f59e0b"
                    strokeWidth="1.25"
                    strokeDasharray="3 2"
                />

                {/* Time axis labels */}
                <text x={padL} y={h - 2} fontSize="8" fill="#64748b">
                    T+0h
                </text>
                <text
                    x={padL + plotW * 0.5}
                    y={h - 2}
                    textAnchor="middle"
                    fontSize="8"
                    fill="#64748b"
                >
                    T+{Math.round(totalHours / 2)}h
                </text>
                <text
                    x={w - padR}
                    y={h - 2}
                    textAnchor="end"
                    fontSize="8"
                    fill="#64748b"
                >
                    T+{totalHours}h
                </text>
            </svg>

            {!showHandLine && village.handM !== null && (
                <div className="mt-0.5 text-[10px] text-slate-400">
                    Village pin sits on high terrace (+
                    {village.handM.toFixed(1)} m, above chart scale).
                </div>
            )}
        </div>
    );
}

function KpiCard({
    label,
    value,
    sub,
}: {
    label: string;
    value: string;
    sub: string;
}) {
    return (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2">
            <div className="text-[10px] text-slate-400">{label}</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-white">
                {value}
            </div>
            <div className="truncate text-[10px] text-slate-500">{sub}</div>
        </div>
    );
}
