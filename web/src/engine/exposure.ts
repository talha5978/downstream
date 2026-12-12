import { percentile } from "./rng";
import type {
    CorridorData,
    DepthClass,
    PercentileTriplet,
    Reach,
    Village,
    VillageExposure,
} from "./types";

/**
 * Decode an uncompressed corridor.bin buffer:
 *   uint32 N
 *   Uint32Array(N) idx      (flat pixel index: row * width + col)
 *   Uint16Array(N) handDm   (HAND in decimeters; divide by 10 for meters)
 *   Uint16Array(N) reach    (reach index)
 */
export function decodeCorridorBuffer(buffer: ArrayBuffer): CorridorData {
    if (buffer.byteLength < 4) {
        throw new Error("Corridor buffer too small to contain header.");
    }
    const view = new DataView(buffer);
    const count = view.getUint32(0, true);
    const expectedBytes = 4 + count * 8;
    if (buffer.byteLength !== expectedBytes) {
        throw new Error(
            `Corridor buffer size mismatch: expected ${expectedBytes} bytes for ${count} cells, got ${buffer.byteLength}.`,
        );
    }

    const idx = new Uint32Array(buffer, 4, count);
    const handDm = new Uint16Array(buffer, 4 + count * 4, count);
    const reach = new Uint16Array(buffer, 4 + count * 6, count);
    return { count, idx, handDm, reach };
}


/** Browser helper: fetch corridor.bin.gz, handling both auto-decompressed and raw gzip responses. */
export async function fetchCorridor(url: string): Promise<CorridorData> {
    const resp = await fetch(url);
    if (!resp.ok) {
        throw new Error(`Failed to load ${url}: HTTP ${resp.status}`);
    }
    const raw = await resp.arrayBuffer();

    // If the server sent Content-Encoding: gzip, the browser already decompressed it.
    if (raw.byteLength >= 4) {
        const count = new DataView(raw).getUint32(0, true);
        if (raw.byteLength === 4 + count * 8) {
            return decodeCorridorBuffer(raw);
        }
    }

    // Otherwise check for gzip magic bytes (0x1f 0x8b) and decompress in-browser.
    const bytes = new Uint8Array(raw);
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const ds = new DecompressionStream("gzip");
        const decompressed = new Blob([raw]).stream().pipeThrough(ds);
        const buffer = await new Response(decompressed).arrayBuffer();
        return decodeCorridorBuffer(buffer);
    }

    throw new Error(
        `Unexpected corridor format for ${url} (${raw.byteLength} bytes, header: 0x${bytes[0]?.toString(16)} 0x${bytes[1]?.toString(16)})`,
    );
}

/** Map peak flood depth (m) to the discrete exposure classes in the build brief. */
export function classifyDepth(depthM: number | null): DepthClass {
    if (depthM === null || depthM <= 0.01) return "none";
    if (depthM < 0.5) return "shallow";
    if (depthM < 1.5) return "moderate";
    return "deep";
}

export function toTriplet(values: number[]): PercentileTriplet {
    if (values.length === 0) {
        return { p10: null, p50: null, p90: null };
    }
    return {
        p10: percentile(values, 0.1),
        p50: percentile(values, 0.5),
        p90: percentile(values, 0.9),
    };
}

export interface VillageRunAccumulator {
    village: Village;
    distKm: number | null;
    waveArrivalsMin: number[];
    timesToPeakMin: number[];
    peakStagesM: number[];
    inundationArrivalsMin: number[];
    peakDepthsM: number[];
    inundatedRuns: number;
}

export function createVillageAccumulators(
    villages: Village[],
    reaches: Reach[],
): VillageRunAccumulator[] {
    return villages.map((v) => ({
        village: v,
        distKm:
            v.reachId !== null && v.reachId >= 0 && v.reachId < reaches.length
                ? reaches[v.reachId].distKm
                : null,
        waveArrivalsMin: [],
        timesToPeakMin: [],
        peakStagesM: [],
        inundationArrivalsMin: [],
        peakDepthsM: [],
        inundatedRuns: 0,
    }));
}

export function finalizeVillageExposures(
    accumulators: VillageRunAccumulator[],
    ensembleSize: number,
): VillageExposure[] {
    return accumulators.map((acc) => {
        const peakDepthTriplet = toTriplet(acc.peakDepthsM);
        return {
            villageId: acc.village.id,
            name: acc.village.name,
            reachId: acc.village.reachId,
            distKm: acc.distKm,
            handM: acc.village.hand,
            waveArrivalMin: toTriplet(acc.waveArrivalsMin),
            timeToPeakMin: toTriplet(acc.timesToPeakMin),
            peakStageM: toTriplet(acc.peakStagesM),
            inundationArrivalMin: toTriplet(acc.inundationArrivalsMin),
            peakDepthM: peakDepthTriplet,
            inundationProb:
                ensembleSize > 0 ? acc.inundatedRuns / ensembleSize : 0,
            depthClass: classifyDepth(peakDepthTriplet.p50),
        };
    });
}

/**
 * Compute per-corridor-cell flood probability across all ensemble runs.
 * reachPeakStages is laid out reach-major: [reachId * ensembleSize + runIdx].
 */
export function computeCellFloodProbability(
    corridor: CorridorData,
    reachPeakStages: Float32Array,
    runTerrainOffsets: Float32Array,
    ensembleSize: number,
): Float32Array {
    const nCells = corridor.count;
    const prob = new Float32Array(nCells);
    if (nCells === 0 || ensembleSize <= 0) return prob;

    const invN = 1.0 / ensembleSize;
    const { handDm, reach } = corridor;

    for (let c = 0; c < nCells; c++) {
        const handM = handDm[c] * 0.1;
        const baseOffset = reach[c] * ensembleSize;
        let hits = 0;
        for (let r = 0; r < ensembleSize; r++) {
            if (
                reachPeakStages[baseOffset + r] >
                handM + runTerrainOffsets[r]
            ) {
                hits++;
            }
        }
        prob[c] = hits * invN;
    }

    return prob;
}
