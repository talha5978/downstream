import { useCallback, useEffect, useRef, useState } from "react";
import { loadValleyBundle, type ValleyBundle } from "../engine/loader";
import type { EnsembleResult, ScenarioInput } from "../engine/types";
import {
    exportExposureCsv,
    parseUrlState,
    syncUrlState,
} from "../utils/scenarioShare";
import type {
    SimWorkerRequest,
    SimWorkerResponse,
} from "../workers/sim.worker";
import { ControlSidebar } from "./ControlSidebar";
import type { OverlayMode } from "./floodCanvas";
import { MethodDrawer } from "./MethodDrawer";
import { TimelineBar } from "./TimelineBar";
import { ValleyMap } from "./ValleyMap";
import { VillageTable } from "./VillageTable";

const DEFAULT_SCENARIO: ScenarioInput = {
    volumeM3: 6_000_000,
    damType: "ice",
    manningN: 0.06,
    terrainSigmaM: 2.5,
    baseflowM3s: 40,
    ensembleSize: 300,
    horizonS: 8 * 3600,
    dtS: 30,
    seed: 42,
};

export function DownstreamApp() {
    const initialUrlRef = useRef(parseUrlState());
    const useUrlOverridesOnceRef = useRef(
        initialUrlRef.current.hasCustomScenario,
    );

    const [valleyId, setValleyId] = useState<string>(
        initialUrlRef.current.valleyId ?? "hassanabad-hunza",
    );
    const [bundle, setBundle] = useState<ValleyBundle | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [scenario, setScenario] = useState<ScenarioInput>({
        ...DEFAULT_SCENARIO,
        ...initialUrlRef.current.scenarioPatch,
    });
    const [isDirty, setIsDirty] = useState<boolean>(false);
    const [isRunning, setIsRunning] = useState<boolean>(false);
    const [result, setResult] = useState<EnsembleResult | null>(null);

    const [overlayMode, setOverlayMode] = useState<OverlayMode>("probability");
    const [stepIdx, setStepIdx] = useState<number>(0);
    const [isPlaying, setIsPlaying] = useState<boolean>(false);
    const [speed, setSpeed] = useState<number>(2);
    const [selectedVillageId, setSelectedVillageId] = useState<string | null>(
        null,
    );
    const [methodsOpen, setMethodsOpen] = useState<boolean>(false);
    const [copiedLink, setCopiedLink] = useState<boolean>(false);
    const [leftOpen, setLeftOpen] = useState<boolean>(true);
    const [rightOpen, setRightOpen] = useState<boolean>(true);

    const workerRef = useRef<Worker | null>(null);
    const reqIdRef = useRef<number>(0);

    // Spawn Web Worker once on mount
    useEffect(() => {
        const worker = new Worker(
            new URL("../workers/sim.worker.ts", import.meta.url),
            { type: "module" },
        );
        worker.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
            const msg = event.data;
            if (msg.requestId !== reqIdRef.current) return;
            if (msg.type === "result") {
                setResult(msg.result);
                setIsRunning(false);
                setIsDirty(false);
            } else {
                setLoadError(msg.message);
                setIsRunning(false);
            }
        };
        workerRef.current = worker;
        return () => {
            worker.terminate();
            workerRef.current = null;
        };
    }, []);

    const triggerSimulation = useCallback(
        (
            activeValleyId: string,
            activeBundle: ValleyBundle,
            activeScenario: ScenarioInput,
        ) => {
            const worker = workerRef.current;
            if (!worker) return;
            syncUrlState(activeValleyId, activeScenario);
            const requestId = ++reqIdRef.current;
            setIsRunning(true);
            setLoadError(null);
            worker.postMessage({
                type: "run",
                requestId,
                reaches: activeBundle.reaches,
                villages: activeBundle.villages,
                corridor: activeBundle.corridor,
                scenario: activeScenario,
            } satisfies SimWorkerRequest);
        },
        [],
    );

    // Load valley bundle on valley switch, apply defaults (unless first load had URL params), and run
    useEffect(() => {
        let cancelled = false;
        setBundle(null);
        setResult(null);
        setSelectedVillageId(null);
        setIsPlaying(false);
        setStepIdx(0);
        setLoadError(null);

        loadValleyBundle(valleyId)
            .then((loaded) => {
                if (cancelled) return;
                setBundle(loaded);

                let nextScenario: ScenarioInput;
                if (useUrlOverridesOnceRef.current) {
                    useUrlOverridesOnceRef.current = false;
                    nextScenario = {
                        ...DEFAULT_SCENARIO,
                        damType:
                            loaded.meta.defaults?.damType ??
                            DEFAULT_SCENARIO.damType,
                        volumeM3:
                            loaded.meta.defaults?.volumeM3 ??
                            DEFAULT_SCENARIO.volumeM3,
                        ...initialUrlRef.current.scenarioPatch,
                    };
                } else {
                    nextScenario = {
                        ...DEFAULT_SCENARIO,
                        damType:
                            loaded.meta.defaults?.damType ??
                            DEFAULT_SCENARIO.damType,
                        volumeM3:
                            loaded.meta.defaults?.volumeM3 ??
                            DEFAULT_SCENARIO.volumeM3,
                    };
                }

                setScenario(nextScenario);
                setIsDirty(false);
                triggerSimulation(valleyId, loaded, nextScenario);
            })
            .catch((err) => {
                if (cancelled) return;
                setLoadError(err instanceof Error ? err.message : String(err));
            });

        return () => {
            cancelled = true;
        };
    }, [valleyId, triggerSimulation]);

    // Playback animation loop
    useEffect(() => {
        if (!isPlaying || !result) return;
        const maxStep = result.numSteps - 1;
        let rafId = 0;
        let lastTime = performance.now();

        const tick = (now: number) => {
            const dtMs = now - lastTime;
            const stepIntervalMs = 50 / speed;
            if (dtMs >= stepIntervalMs) {
                const advance = Math.max(1, Math.floor(dtMs / stepIntervalMs));
                lastTime = now;
                setStepIdx((prev) => {
                    const next = prev + advance;
                    if (next >= maxStep) {
                        setIsPlaying(false);
                        return maxStep;
                    }
                    return next;
                });
            }
            rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [isPlaying, speed, result]);

    // Trigger window resize so MapLibre fills freed space when sidebars toggle
    useEffect(() => {
        const id = window.setTimeout(() => {
            window.dispatchEvent(new Event("resize"));
        }, 50);
        return () => window.clearTimeout(id);
    }, [leftOpen, rightOpen]);

    const handleChangeScenario = (patch: Partial<ScenarioInput>) => {
        setScenario((prev) => ({ ...prev, ...patch }));
        setIsDirty(true);
    };

    const handleRun = () => {
        if (!bundle) return;
        setIsPlaying(false);
        triggerSimulation(valleyId, bundle, scenario);
    };

    const handleCopyLink = () => {
        const url = syncUrlState(valleyId, scenario);
        if (navigator.clipboard && url) {
            navigator.clipboard.writeText(url).catch(() => {});
        }
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
    };

    const handleExportCsv = () => {
        if (!result) return;
        exportExposureCsv(valleyId, scenario, result);
    };

    return (
        <div className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
            {leftOpen && (
                <ControlSidebar
                    valleyId={valleyId}
                    onChangeValley={setValleyId}
                    scenario={scenario}
                    onChangeScenario={handleChangeScenario}
                    isDirty={isDirty}
                    isRunning={isRunning}
                    onRun={handleRun}
                    result={result}
                    stepIdx={stepIdx}
                    onOpenMethods={() => setMethodsOpen(true)}
                    onCopyLink={handleCopyLink}
                    copiedLink={copiedLink}
                />
            )}

            <main className="relative flex-1 bg-slate-950">
                {/* Sidebar collapse toggles */}
                <button
                    type="button"
                    onClick={() => setLeftOpen((o) => !o)}
                    title={leftOpen ? "Hide controls" : "Show controls"}
                    className="absolute top-1/2 left-0 z-20 -translate-y-1/2 rounded-r-md border border-l-0 border-slate-700 bg-slate-900/90 px-1 py-3 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                    {leftOpen ? "‹" : "›"}
                </button>
                <button
                    type="button"
                    onClick={() => setRightOpen((o) => !o)}
                    title={
                        rightOpen ? "Hide village table" : "Show village table"
                    }
                    className="absolute top-1/2 right-0 z-20 -translate-y-1/2 rounded-l-md border border-r-0 border-slate-700 bg-slate-900/90 px-1 py-3 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                    {rightOpen ? "›" : "‹"}
                </button>

                {loadError && (
                    <div className="absolute top-16 left-3 z-20 max-w-md rounded-lg border border-red-500/50 bg-red-950/90 px-3 py-2 text-xs text-red-200">
                        Error: {loadError}
                    </div>
                )}

                {bundle ? (
                    <ValleyMap
                        bundle={bundle}
                        result={result}
                        overlayMode={overlayMode}
                        stepIdx={stepIdx}
                        isPlaying={isPlaying}
                        selectedVillageId={selectedVillageId}
                        onSelectVillage={setSelectedVillageId}
                    />
                ) : (
                    <div className="flex h-full items-center justify-center text-sm text-slate-400">
                        Loading terrain bundle for {valleyId}…
                    </div>
                )}

                <TimelineBar
                    overlayMode={overlayMode}
                    onChangeMode={(m) => {
                        setOverlayMode(m);
                        if (m === "probability") setIsPlaying(false);
                    }}
                    stepIdx={stepIdx}
                    numSteps={result?.numSteps ?? 961}
                    dtS={result?.dtS ?? 30}
                    isPlaying={isPlaying}
                    speed={speed}
                    onTogglePlay={() => {
                        if (result && stepIdx >= result.numSteps - 1) {
                            setStepIdx(0);
                        }
                        setIsPlaying((p) => !p);
                    }}
                    onSeek={(s) => {
                        setIsPlaying(false);
                        setStepIdx(s);
                    }}
                    onChangeSpeed={setSpeed}
                    disabled={!result || isRunning}
                />
            </main>

            {rightOpen && (
                <VillageTable
                    result={result}
                    selectedVillageId={selectedVillageId}
                    onSelectVillage={setSelectedVillageId}
                    onExportCsv={handleExportCsv}
                    stepIdx={stepIdx}
                    isRunning={isRunning}
                />
            )}

            <MethodDrawer
                open={methodsOpen}
                onClose={() => setMethodsOpen(false)}
            />
        </div>
    );
}
