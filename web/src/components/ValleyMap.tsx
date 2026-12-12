import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection, Point } from "geojson";
import type { ValleyBundle } from "../engine/loader";
import type { EnsembleResult, VillageExposure } from "../engine/types";
import {
    renderProbabilityOverlay,
    renderWaveOverlay,
    type OverlayMode,
} from "./floodCanvas";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

interface ValleyMapProps {
    bundle: ValleyBundle;
    result: EnsembleResult | null;
    overlayMode: OverlayMode;
    stepIdx: number;
    isPlaying: boolean;
    selectedVillageId: string | null;
    onSelectVillage: (villageId: string | null) => void;
}

function buildVillageGeoJson(
    bundle: ValleyBundle,
    result: EnsembleResult | null,
    selectedVillageId: string | null,
): FeatureCollection<Point> {
    const expMap = new Map<string, VillageExposure>();
    if (result) {
        for (const v of result.villages) {
            expMap.set(v.villageId, v);
        }
    }

    return {
        type: "FeatureCollection",
        features: bundle.villages.map((v) => {
            const exp = expMap.get(v.id);
            const prob = exp?.inundationProb ?? 0;
            const snapped = v.reachId !== null;
            const status = !snapped
                ? "outside"
                : prob >= 0.5
                  ? "high"
                  : prob >= 0.1
                    ? "moderate"
                    : "terrace";

            return {
                type: "Feature",
                geometry: { type: "Point", coordinates: [v.lon, v.lat] },
                properties: {
                    id: v.id,
                    name: v.name,
                    status,
                    selected: v.id === selectedVillageId ? 1 : 0,
                    distKm: exp?.distKm ?? -1,
                    handM: v.hand ?? -1,
                    waveP50: exp?.waveArrivalMin.p50 ?? -1,
                    stageP50: exp?.peakStageM.p50 ?? -1,
                    inundProb: prob,
                    depthP50: exp?.peakDepthM.p50 ?? 0,
                },
            };
        }),
    };
}

export function ValleyMap({
    bundle,
    result,
    overlayMode,
    stepIdx,
    isPlaying,
    selectedVillageId,
    onSelectVillage,
}: ValleyMapProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const mapLoadedRef = useRef<boolean>(false);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
    const imgDataRef = useRef<ImageData | null>(null);
    const popupRef = useRef<maplibregl.Popup | null>(null);
    const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
    const boundsRef = useRef<[[number, number], [number, number]] | null>(null);

    const onSelectRef = useRef(onSelectVillage);
    onSelectRef.current = onSelectVillage;

    const latestRef = useRef({
        bundle,
        result,
        overlayMode,
        stepIdx,
        isPlaying,
        selectedVillageId,
    });
    latestRef.current = {
        bundle,
        result,
        overlayMode,
        stepIdx,
        isPlaying,
        selectedVillageId,
    };

    const paintFloodCanvas = () => {
        const map = mapRef.current;
        const ctx = ctxRef.current;
        const imgData = imgDataRef.current;
        if (!map || !mapLoadedRef.current || !ctx || !imgData) return;

        const cur = latestRef.current;
        if (!cur.result) {
            imgData.data.fill(0);
            ctx.putImageData(imgData, 0, 0);
        } else if (cur.overlayMode === "probability") {
            renderProbabilityOverlay(
                ctx,
                imgData,
                cur.bundle.corridor,
                cur.result.cellFloodProb,
            );
        } else {
            renderWaveOverlay(
                ctx,
                imgData,
                cur.bundle.corridor,
                cur.result,
                cur.stepIdx,
            );
        }

        const src = map.getSource("flood-canvas") as
            | maplibregl.CanvasSource
            | undefined;
        if (!src) return;

        // Keep CanvasSource active during playback; for single-frame updates,
        // wait until MapLibre finishes uploading the texture on the next render.
        src.play();
        map.triggerRepaint();
        if (!cur.isPlaying) {
            map.once("render", () => {
                if (!latestRef.current.isPlaying) {
                    src.pause();
                }
            });
        }
    };

    // Initialize MapLibre instance whenever the active valley bundle changes
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        mapLoadedRef.current = false;
        const { meta } = bundle;
        const canvas = document.createElement("canvas");
        canvas.width = meta.width;
        canvas.height = meta.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: false });
        if (!ctx) return;

        canvasRef.current = canvas;
        ctxRef.current = ctx;
        imgDataRef.current = ctx.createImageData(meta.width, meta.height);

        const lons = meta.corners.map((c) => c[0]);
        const lats = meta.corners.map((c) => c[1]);
        const bounds: [[number, number], [number, number]] = [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
        ];
        boundsRef.current = bounds;
        const map = new maplibregl.Map({
            container,
            style: {
                version: 8,
                sources: {
                    hillshade: {
                        type: "image",
                        url: bundle.hillshadeUrl,
                        coordinates: meta.corners,
                    },
                    stem: {
                        type: "geojson",
                        data: {
                            type: "Feature",
                            geometry: {
                                type: "LineString",
                                coordinates: meta.stemLine ?? [],
                            },
                            properties: {},
                        },
                    },
                    lake: {
                        type: "geojson",
                        data: {
                            type: "Feature",
                            geometry: {
                                type: "Point",
                                coordinates: [meta.lake.lon, meta.lake.lat],
                            },
                            properties: { name: meta.lake.name },
                        },
                    },
                    villages: {
                        type: "geojson",
                        data: buildVillageGeoJson(bundle, null, null),
                    },
                },
                layers: [
                    {
                        id: "bg",
                        type: "background",
                        paint: { "background-color": "#090e17" },
                    },
                    {
                        id: "hillshade-layer",
                        type: "raster",
                        source: "hillshade",
                        paint: { "raster-opacity": 0.95 },
                    },
                    {
                        id: "stem-layer",
                        type: "line",
                        source: "stem",
                        paint: {
                            "line-color": "#38bdf8",
                            "line-width": 1.6,
                            "line-opacity": 0.45,
                        },
                    },
                    {
                        id: "lake-halo",
                        type: "circle",
                        source: "lake",
                        paint: {
                            "circle-radius": 13,
                            "circle-color": "#22d3ee",
                            "circle-opacity": 0.28,
                        },
                    },
                    {
                        id: "lake-pin",
                        type: "circle",
                        source: "lake",
                        paint: {
                            "circle-radius": 6,
                            "circle-color": "#06b6d4",
                            "circle-stroke-width": 2,
                            "circle-stroke-color": "#f8fafc",
                        },
                    },
                    {
                        id: "village-pins",
                        type: "circle",
                        source: "villages",
                        paint: {
                            "circle-radius": [
                                "case",
                                ["==", ["get", "selected"], 1],
                                8,
                                5,
                            ],
                            "circle-color": [
                                "match",
                                ["get", "status"],
                                "high",
                                "#ef4444",
                                "moderate",
                                "#f59e0b",
                                "terrace",
                                "#38bdf8",
                                "#64748b",
                            ],
                            "circle-stroke-width": [
                                "case",
                                ["==", ["get", "selected"], 1],
                                2.5,
                                1.5,
                            ],
                            "circle-stroke-color": "#f8fafc",
                        },
                    },
                ],
            },
            bounds,
            fitBoundsOptions: { padding: 36 },
            attributionControl: false,
        });

        map.addControl(
            new maplibregl.NavigationControl({ showCompass: false }),
            "top-right",
        );
        map.addControl(
            new maplibregl.ScaleControl({ unit: "metric" }),
            "bottom-left",
        );

        map.on("load", () => {
            map.addSource("flood-canvas", {
                type: "canvas",
                canvas,
                coordinates: meta.corners,
                animate: false,
            });
            map.addLayer(
                {
                    id: "flood-layer",
                    type: "raster",
                    source: "flood-canvas",
                    paint: {
                        "raster-fade-duration": 0,
                        "raster-resampling": "nearest",
                        "raster-opacity": 0.9,
                    },
                },
                "lake-halo",
            );

            mapLoadedRef.current = true;
            const cur = latestRef.current;
            const vSrc = map.getSource("villages") as
                | maplibregl.GeoJSONSource
                | undefined;
            if (vSrc) {
                vSrc.setData(
                    buildVillageGeoJson(
                        cur.bundle,
                        cur.result,
                        cur.selectedVillageId,
                    ),
                );
            }
            paintFloodCanvas();
        });

        map.on("mouseenter", "village-pins", (e) => {
            map.getCanvas().style.cursor = "pointer";
            const feat = e.features?.[0];
            if (!feat || feat.geometry.type !== "Point") return;
            const props = feat.properties ?? {};
            const coords = feat.geometry.coordinates as [number, number];
            const waveP50 = Number(props.waveP50);
            const distKm = Number(props.distKm);
            const inundProb = Number(props.inundProb);

            const sub =
                distKm >= 0
                    ? waveP50 >= 0
                        ? `Wave ${Math.round(waveP50)}m · ${
                              inundProb >= 0.05
                                  ? `${Math.round(inundProb * 100)}% pin flood`
                                  : "Terrace pin"
                          }`
                        : `${distKm.toFixed(1)} km downstream`
                    : "Outside corridor";

            hoverPopupRef.current?.remove();
            hoverPopupRef.current = new maplibregl.Popup({
                closeButton: false,
                closeOnClick: false,
                offset: 10,
            })
                .setLngLat(coords)
                .setHTML(
                    `<div style="font-size:11px;line-height:1.35"><b style="color:#f8fafc">${props.name}</b><div style="color:#94a3b8">${sub}</div></div>`,
                )
                .addTo(map);
        });

        map.on("mouseleave", "village-pins", () => {
            map.getCanvas().style.cursor = "";
            hoverPopupRef.current?.remove();
            hoverPopupRef.current = null;
        });

        map.on("click", "village-pins", (e) => {
            const feat = e.features?.[0];
            if (!feat || feat.geometry.type !== "Point") return;
            const props = feat.properties ?? {};
            const id = String(props.id ?? "");
            onSelectRef.current(id || null);

            const coords = feat.geometry.coordinates as [number, number];
            const distKm = Number(props.distKm);
            const handM = Number(props.handM);
            const waveP50 = Number(props.waveP50);
            const stageP50 = Number(props.stageP50);
            const inundProb = Number(props.inundProb);
            const depthP50 = Number(props.depthP50);

            const html = `
                <div style="font-size:12px;line-height:1.45;min-width:170px">
                    <div style="font-weight:600;font-size:13px;margin-bottom:4px;color:#f8fafc">${props.name}</div>
                    ${
                        distKm >= 0
                            ? `<div>Downstream: <b>${distKm.toFixed(1)} km</b></div>
                               <div>Pin elev (HAND): <b>+${handM.toFixed(1)} m</b></div>
                               <div>Riverfront wave: <b>${waveP50 >= 0 ? `${waveP50.toFixed(0)} min` : "—"}</b></div>
                               <div>Peak river stage: <b>${stageP50 >= 0 ? `${stageP50.toFixed(1)} m` : "—"}</b></div>
                               <div style="margin-top:4px;padding-top:4px;border-top:1px solid #334155">
                                 ${
                                     inundProb > 0.01
                                         ? `Pin flood prob: <b style="color:#f87171">${Math.round(inundProb * 100)}%</b> (${depthP50.toFixed(1)} m p50)`
                                         : `<span style="color:#94a3b8">Terrace pin above modeled stage</span>`
                                 }
                               </div>`
                            : `<div style="color:#94a3b8">Outside 40 m corridor mask</div>`
                    }
                </div>
            `;
            
            hoverPopupRef.current?.remove();
            popupRef.current?.remove();
            popupRef.current = new maplibregl.Popup({
                closeButton: true,
                offset: 10,
            })
                .setLngLat(coords)
                .setHTML(html)
                .addTo(map);
        });

        map.on("click", "lake-pin", (e) => {
            const feat = e.features?.[0];
            if (!feat || feat.geometry.type !== "Point") return;
            const coords = feat.geometry.coordinates as [number, number];
            popupRef.current?.remove();
            popupRef.current = new maplibregl.Popup({
                closeButton: true,
                offset: 10,
            })
                .setLngLat(coords)
                .setHTML(
                    `<div style="font-size:12px"><b>${meta.lake.name}</b><div style="color:#94a3b8">Breach Origin (${meta.lake.lat.toFixed(3)}°N, ${meta.lake.lon.toFixed(3)}°E)</div></div>`,
                )
                .addTo(map);
        });

        mapRef.current = map;

        return () => {
            mapLoadedRef.current = false;
            popupRef.current?.remove();
            hoverPopupRef.current?.remove();
            map.remove();
            mapRef.current = null;
            canvasRef.current = null;
            ctxRef.current = null;
            imgDataRef.current = null;
        };
    }, [bundle]);

    // Repaint flood overlay when ensemble result, mode, playback state, or step changes
    useEffect(() => {
        paintFloodCanvas();
    }, [bundle, result, overlayMode, stepIdx, isPlaying]);

    // Sync village GeoJSON pins
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !mapLoadedRef.current) return;
        const src = map.getSource("villages") as
            | maplibregl.GeoJSONSource
            | undefined;
        if (src) {
            src.setData(buildVillageGeoJson(bundle, result, selectedVillageId));
        }
    }, [bundle, result, selectedVillageId]);

    // Smooth flyTo when user selects a village row
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !selectedVillageId) return;
        const v = bundle.villages.find((x) => x.id === selectedVillageId);
        if (!v) return;
        map.easeTo({
            center: [v.lon, v.lat],
            zoom: Math.max(map.getZoom(), 11.8),
            duration: 550,
        });
    }, [bundle, selectedVillageId]);

    return (
        <div className="relative h-full w-full">
            <div ref={containerRef} className="h-full w-full" />

            {/* Top-left scenario disclaimer & valley badge */}
            <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5">
                <div className="rounded-lg border border-amber-500/40 bg-slate-950/85 px-3 py-1.5 text-[11px] font-medium text-amber-300 backdrop-blur">
                    Hypothetical GLOF Scenario Simulator — Not an Official
                    Forecast or Warning
                </div>
                <div className="w-fit rounded-lg border border-slate-700/70 bg-slate-950/80 px-3 py-1 text-xs text-slate-300 backdrop-blur">
                    <span className="font-semibold text-slate-100">
                        {bundle.meta.name}
                    </span>
                    <span className="mx-2 text-slate-600">|</span>
                    <span>{bundle.meta.stemLengthKm} km stem</span>
                    <span className="mx-2 text-slate-600">|</span>
                    <span>{bundle.reaches.length} reaches</span>
                </div>
            </div>

            <button
                type="button"
                onClick={() => {
                    const map = mapRef.current;
                    const b = boundsRef.current;
                    if (map && b) {
                        map.fitBounds(b, { padding: 36, duration: 500 });
                    }
                }}
                title="Reset valley extent"
                className="absolute top-21.5 right-2.5 z-10 rounded-md border border-slate-700 bg-slate-900/95 px-2 py-1 text-[11px] font-medium text-slate-200 shadow hover:border-cyan-500/60 hover:text-cyan-200"
            >
                Reset
            </button>

            {/* Bottom-right map legend */}
            <div className="pointer-events-none absolute right-3 bottom-20 rounded-lg border border-slate-700/80 bg-slate-950/85 p-2.5 text-[11px] text-slate-300 backdrop-blur">
                <div className="mb-1.5 font-semibold text-slate-100">
                    {overlayMode === "probability"
                        ? "Ensemble Flood Probability"
                        : "Median-Run Flood Depth"}
                </div>
                {overlayMode === "probability" ? (
                    <div className="flex flex-col gap-1">
                        <LegendSwatch color="#7dd3fc" label="5 – 25%" />
                        <LegendSwatch color="#38bdf8" label="25 – 50%" />
                        <LegendSwatch color="#2563eb" label="50 – 80%" />
                        <LegendSwatch color="#1e3a8a" label="80 – 100%" />
                    </div>
                ) : (
                    <div className="flex flex-col gap-1">
                        <LegendSwatch
                            color="#38bdf8"
                            label="Shallow (0.05 – 0.5 m)"
                        />
                        <LegendSwatch
                            color="#2563eb"
                            label="Moderate (0.5 – 1.5 m)"
                        />
                        <LegendSwatch color="#1e3a8a" label="Deep (> 1.5 m)" />
                    </div>
                )}
                <div className="mt-2 flex flex-col gap-1 border-t border-slate-800 pt-1.5">
                    <LegendDot color="#06b6d4" label="Glacial lake breach" />
                    <LegendDot
                        color="#ef4444"
                        label="Village pin (≥50% flooded)"
                    />
                    <LegendDot
                        color="#38bdf8"
                        label="Riverfront / terrace pin"
                    />
                </div>
            </div>
        </div>
    );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
    return (
        <div className="flex items-center gap-2">
            <span
                className="inline-block h-2.5 w-4 rounded-sm"
                style={{ backgroundColor: color }}
            />
            <span>{label}</span>
        </div>
    );
}

function LegendDot({ color, label }: { color: string; label: string }) {
    return (
        <div className="flex items-center gap-2">
            <span
                className="inline-block h-2.5 w-2.5 rounded-full border border-white/80"
                style={{ backgroundColor: color }}
            />
            <span>{label}</span>
        </div>
    );
}
