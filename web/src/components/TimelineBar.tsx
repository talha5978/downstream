import type { OverlayMode } from "./floodCanvas";

interface TimelineBarProps {
    overlayMode: OverlayMode;
    onChangeMode: (mode: OverlayMode) => void;
    stepIdx: number;
    numSteps: number;
    dtS: number;
    isPlaying: boolean;
    speed: number;
    onTogglePlay: () => void;
    onSeek: (step: number) => void;
    onChangeSpeed: (speed: number) => void;
    disabled: boolean;
}

function formatElapsed(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `T+${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function TimelineBar({
    overlayMode,
    onChangeMode,
    stepIdx,
    numSteps,
    dtS,
    isPlaying,
    speed,
    onTogglePlay,
    onSeek,
    onChangeSpeed,
    disabled,
}: TimelineBarProps) {
    const elapsedS = stepIdx * dtS;
    const totalS = Math.max(1, numSteps - 1) * dtS;

    return (
        <div className="pointer-events-auto absolute right-3 bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-700/80 bg-slate-950/90 px-3.5 py-2.5 text-xs text-slate-200 shadow-2xl backdrop-blur">
            {/* Overlay mode switcher */}
            <div className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                <button
                    type="button"
                    onClick={() => onChangeMode("probability")}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        overlayMode === "probability"
                            ? "bg-cyan-500 text-slate-950"
                            : "text-slate-400 hover:text-slate-200"
                    }`}
                >
                    Probability Map
                </button>
                <button
                    type="button"
                    onClick={() => onChangeMode("wave")}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        overlayMode === "wave"
                            ? "bg-cyan-500 text-slate-950"
                            : "text-slate-400 hover:text-slate-200"
                    }`}
                >
                    Wave Animation
                </button>
            </div>

            {/* Playback controls */}
            <div className="flex items-center gap-1.5">
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                        if (overlayMode !== "wave") onChangeMode("wave");
                        onTogglePlay();
                    }}
                    className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 font-semibold text-cyan-300 hover:bg-slate-800 disabled:opacity-40"
                >
                    {isPlaying ? "Pause" : "Play"}
                </button>
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                        onChangeSpeed(speed === 1 ? 2 : speed === 2 ? 4 : 1)
                    }
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                    {speed}×
                </button>
            </div>

            {/* Scrubber */}
            <div className="flex flex-1 items-center gap-2.5 min-w-45">
                <span className="w-16 font-mono text-xs font-semibold text-amber-300">
                    {formatElapsed(elapsedS)}
                </span>
                <input
                    type="range"
                    min={0}
                    max={Math.max(1, numSteps - 1)}
                    value={stepIdx}
                    disabled={disabled}
                    onChange={(e) => {
                        if (overlayMode !== "wave") onChangeMode("wave");
                        onSeek(parseInt(e.target.value, 10));
                    }}
                    className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-800 accent-amber-400"
                />
                <span className="font-mono text-[11px] text-slate-500">
                    {formatElapsed(totalS)}
                </span>
            </div>
        </div>
    );
}
