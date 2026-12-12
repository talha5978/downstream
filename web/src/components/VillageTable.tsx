import type { EnsembleResult, VillageExposure } from "../engine/types";

interface VillageTableProps {
    result: EnsembleResult | null;
    selectedVillageId: string | null;
    onSelectVillage: (id: string) => void;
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
    isRunning,
}: VillageTableProps) {
    const snapped = result?.villages.filter((v) => v.reachId !== null) ?? [];
    const outsideCount = (result?.villages.length ?? 0) - snapped.length;
    const inundatedCount = snapped.filter(
        (v) => v.inundationProb >= 0.1,
    ).length;

    return (
        <aside className="flex h-full w-97.5 shrink-0 flex-col border-l border-slate-800 bg-slate-950 text-slate-200">
            {/* Summary KPIs */}
            <div className="border-b border-slate-800 p-3.5">
                <div className="mb-2 flex items-center justify-between">
                    <h2 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
                        Downstream Exposure
                    </h2>
                    {result && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            N = {result.ensembleSize} runs
                        </span>
                    )}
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
                                            onSelectVillage(v.villageId)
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
