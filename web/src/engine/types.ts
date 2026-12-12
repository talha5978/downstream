export type DamType = "moraine" | "ice";

export interface ValleyMeta {
    id: string;
    name: string;
    region?: string;
    /** Raster outer corners [lon, lat] ordered TL, TR, BR, BL for MapLibre image/canvas quad */
    corners: [
        [number, number],
        [number, number],
        [number, number],
        [number, number],
    ];
    cellSizeM: number;
    width: number;
    height: number;
    lake: {
        name: string;
        lon: number;
        lat: number;
    };
    defaults?: {
        damType: DamType;
        volumeM3: number;
    };
    stemLengthKm: number;
    stemLine?: [number, number][];
}

export interface Reach {
    id: number;
    distKm: number;
    lengthM: number;
    slope: number;
    bedZ: number;
    /** Stage grid (m) */
    h: number[];
    /** Cross-sectional area A(h) (m^2) */
    area: number[];
    /** Top width B(h) (m) */
    topWidth: number[];
}

export interface Village {
    id: string;
    name: string;
    lon: number;
    lat: number;
    cellIndex: number | null;
    reachId: number | null;
    hand: number | null;
}

export interface CorridorData {
    count: number;
    /** Flat pixel index (row * width + col) */
    idx: Uint32Array;
    /** HAND stored in decimeters (divide by 10 for meters) */
    handDm: Uint16Array;
    /** Reach index per corridor cell */
    reach: Uint16Array;
}

export interface ScenarioInput {
    /** Hypothetical breach volume V in m^3 (0.5M to 30M) */
    volumeM3: number;
    damType: DamType;
    /** Median Manning roughness n (0.035 to 0.10) */
    manningN: number;
    /** Override hydrograph rise fraction (0.1 to 0.7); undefined uses dam-type default */
    riseFraction?: number;
    /** Vertical DEM error std dev sigma in meters (0 to 6) */
    terrainSigmaM: number;
    /** Constant baseflow in m^3/s */
    baseflowM3s: number;
    /** Number of Monte Carlo runs (default 300) */
    ensembleSize: number;
    /** Simulation horizon in seconds (default 8 h = 28800 s) */
    horizonS: number;
    /** Routing timestep in seconds (default 30 s) */
    dtS: number;
    /** Seed for deterministic reproducible ensembles */
    seed: number;
}

export interface PercentileTriplet {
    p10: number | null;
    p50: number | null;
    p90: number | null;
}

export type DepthClass = "none" | "shallow" | "moderate" | "deep";

export interface VillageExposure {
    villageId: string;
    name: string;
    reachId: number | null;
    distKm: number | null;
    handM: number | null;
    /** Wave arrival at the village's river reach (first time stage rises > 0.5 m above baseflow) */
    waveArrivalMin: PercentileTriplet;
    /** Time of peak river stage at the village's reach */
    timeToPeakMin: PercentileTriplet;
    /** Peak river stage at the village's reach (m above bed) */
    peakStageM: PercentileTriplet;
    /** Direct village-center inundation arrival (HAND + delta < stage) */
    inundationArrivalMin: PercentileTriplet;
    /** Peak inundation depth at village pin (m) */
    peakDepthM: PercentileTriplet;
    /** Share of ensemble runs that directly inundate the village pin [0..1] */
    inundationProb: number;
    /** Depth class based on p50 peak depth */
    depthClass: DepthClass;
}

export interface RoutingDiagnostics {
    c0Violations: number;
    c2Violations: number;
    substeppedReaches: number;
    subreachedCount: number;
}

export interface EnsembleResult {
    seed: number;
    ensembleSize: number;
    dtS: number;
    numSteps: number;
    /** Median scenario breach peak discharge (m^3/s) */
    qpPercentiles: PercentileTriplet;
    /** Lake outlet hydrograph for the representative (median-Qp) run */
    outletHydrograph: Float32Array;
    /** Representative run stage matrix flattened: [reach * numSteps + t] */
    repStages: Float32Array;
    /** Representative run terrain offset delta (m) */
    repTerrainOffsetM: number;
    /** Per-reach p50 peak stage (m) */
    medianPeakStages: Float32Array;
    /** Per-corridor-cell flood probability in [0, 1] */
    cellFloodProb: Float32Array;
    /** Per-village exposure summary sorted upstream to downstream */
    villages: VillageExposure[];
    /** Stability diagnostics aggregated across runs */
    diagnostics: RoutingDiagnostics;
    /** Wall-clock compute time in ms */
    elapsedMs: number;
}
